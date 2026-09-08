import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import type { AgendaEvent } from '../../src/core/domain/event.js';
import type { EventDraft, EventReference, NluResult } from '../../src/core/domain/intent.js';
import { iniciarHarness, TZ, USUARIO, type Harness } from './harness.js';

/**
 * Los 10 casos de uso del asistente, ejercitados de extremo a extremo sobre la
 * app real: webhook de WhatsApp (con firma HMAC) -> núcleo -> API web / SSE /
 * recordatorios. Los únicos dobles están en los bordes que necesitan
 * credenciales: el NLU (Claude), la mensajería (Meta) y la transcripción (STT).
 */

export type Actor = 'usuario' | 'asistente' | 'sistema';
export interface Paso {
  actor: Actor;
  texto: string;
}
export interface Caso {
  id: number;
  titulo: string;
  capacidad: string;
  ejecutar(h: Harness, registrar: (actor: Actor, texto: string) => void): Promise<void>;
}

const ahora = () => DateTime.now().setZone(TZ);
const enDias = (dias: number, hora: number, minuto = 0) =>
  ahora().plus({ days: dias }).set({ hour: hora, minute: minuto, second: 0, millisecond: 0 });
/** Próximo día de la semana (1=lunes … 7=domingo), como resolvería el NLU "el jueves". */
const proximo = (diaSemana: number, hora: number, desde = ahora()) => {
  let dia = desde.plus({ days: 1 }).set({ hour: hora, minute: 0, second: 0, millisecond: 0 });
  while (dia.weekday !== diaSemana) dia = dia.plus({ days: 1 });
  return dia;
};
const hoyA = (hora: number) => ahora().set({ hour: hora, minute: 0, second: 0, millisecond: 0 });

const crear = (draft: EventDraft): NluResult => ({
  intent: { type: 'create_event', draft },
  missingFields: [],
  clarifyingQuestion: null,
});
const faltaDato = (draft: EventDraft, falta: string[], pregunta: string): NluResult => ({
  intent: { type: 'create_event', draft },
  missingFields: falta,
  clarifyingQuestion: pregunta,
});
const consultar = (desde: DateTime, hasta: DateTime, label: string): NluResult => ({
  intent: { type: 'query_agenda', range: { from: desde.toISO()!, to: hasta.toISO()! }, label },
  missingFields: [],
  clarifyingQuestion: null,
});
const mover = (ref: EventReference, changes: EventDraft): NluResult => ({
  intent: { type: 'update_event', ref, changes },
  missingFields: [],
  clarifyingQuestion: null,
});
const cancelar = (ref: EventReference): NluResult => ({
  intent: { type: 'cancel_event', ref },
  missingFields: [],
  clarifyingQuestion: null,
});
const recordar = (ref: EventReference | null, minutesBefore: number | null): NluResult => ({
  intent: { type: 'add_reminder', ref, minutesBefore },
  missingFields: [],
  clarifyingQuestion: null,
});

async function proximos(h: Harness): Promise<AgendaEvent[]> {
  const { events } = await h.api<{ events: AgendaEvent[] }>(`/api/events/upcoming?userId=${USUARIO}`);
  return events;
}
async function deHoy(h: Harness): Promise<AgendaEvent[]> {
  const { events } = await h.api<{ events: AgendaEvent[] }>(`/api/events/today?userId=${USUARIO}`);
  return events;
}

/** Envía el mensaje del usuario y registra el turno completo en la transcripción. */
async function turno(
  h: Harness,
  registrar: (actor: Actor, texto: string) => void,
  mensaje: string,
): Promise<string> {
  registrar('usuario', mensaje);
  const respuesta = await h.texto(mensaje);
  registrar('asistente', respuesta);
  return respuesta;
}

export const CASOS: Caso[] = [
  {
    id: 1,
    titulo: 'Agendar por texto con lugar y notas',
    capacidad: 'create_event completo + firma HMAC del webhook + API web',
    async ejecutar(h, registrar) {
      const inicio = proximo(4, 10); // jueves
      h.nlu.encolar(
        crear({
          title: 'Presentación de IA aplicada a ventas',
          start: inicio.toISO()!,
          location: 'Polanco',
          durationMinutes: 60,
        }),
      );
      const respuesta = await turno(h, registrar, 'Agéndame una presentación el jueves a las 10 en Polanco sobre IA aplicada a ventas');
      assert.match(respuesta, /Listo, agendado/);
      assert.match(respuesta, /Polanco/);

      const [evento] = await proximos(h);
      assert.equal(evento.title, 'Presentación de IA aplicada a ventas');
      assert.equal(evento.location, 'Polanco');
      assert.ok(evento.start.endsWith('Z'), 'se almacena en UTC');
      assert.equal(DateTime.fromISO(evento.start).toMillis(), inicio.toMillis());
      assert.equal(evento.timezone, TZ);
      registrar('sistema', `Guardado en UTC: ${evento.start} (tz ${evento.timezone}) y visible en /api/events/upcoming`);

      // Un webhook con firma inválida se rechaza sin procesarse.
      const status = await h.webhookCrudo({ entry: [] }, 'sha256=firma-falsa');
      assert.equal(status, 401);
      registrar('sistema', 'Webhook con firma HMAC inválida -> 401 (no se procesa)');
    },
  },
  {
    id: 2,
    titulo: '¿Qué tengo hoy?',
    capacidad: 'query_agenda del día + /api/events/today',
    async ejecutar(h, registrar) {
      h.nlu.encolar(crear({ title: 'Desayuno con Ana', start: hoyA(9).toISO()! }));
      await turno(h, registrar, 'Agenda desayuno con Ana hoy a las 9');
      h.nlu.encolar(crear({ title: 'Demo con cliente', start: hoyA(18).toISO()!, location: 'Zoom' }));
      await turno(h, registrar, 'Y una demo con cliente hoy a las 6 de la tarde por Zoom');

      h.nlu.encolar(consultar(ahora().startOf('day'), ahora().endOf('day'), 'Hoy'));
      const respuesta = await turno(h, registrar, '¿Qué tengo hoy?');
      assert.match(respuesta, /^Hoy:/);
      assert.match(respuesta, /Desayuno con Ana/);
      assert.match(respuesta, /Demo con cliente/);
      assert.ok(respuesta.indexOf('Desayuno') < respuesta.indexOf('Demo'), 'ordenado por hora');

      const hoy = await deHoy(h);
      assert.equal(hoy.length, 2);
      registrar('sistema', `La web (/api/events/today) devuelve ${hoy.length} eventos en el mismo orden`);
    },
  },
  {
    id: 3,
    titulo: '¿Qué tengo esta semana? (y un día vacío)',
    capacidad: 'query_agenda por rango + respuesta cuando no hay nada',
    async ejecutar(h, registrar) {
      h.nlu.encolar(crear({ title: 'Junta de equipo', start: enDias(1, 11).toISO()! }));
      await turno(h, registrar, 'Agenda junta de equipo mañana a las 11');
      const sabado = proximo(6, 14);
      h.nlu.encolar(crear({ title: 'Comida con proveedores', start: sabado.toISO()! }));
      await turno(h, registrar, 'Comida con proveedores el sábado a las 2');

      h.nlu.encolar(consultar(ahora(), ahora().plus({ days: 7 }).endOf('day'), 'Esta semana'));
      const semana = await turno(h, registrar, '¿Qué tengo esta semana?');
      assert.match(semana, /^Esta semana:/);
      assert.match(semana, /Junta de equipo/);
      assert.match(semana, /Comida con proveedores/);

      const libre = enDias(40, 0);
      h.nlu.encolar(consultar(libre.startOf('day'), libre.endOf('day'), 'Ese día'));
      const vacio = await turno(h, registrar, `¿Qué tengo el ${libre.setLocale('es').toFormat('d LLLL')}?`);
      assert.match(vacio, /no tienes nada agendado/);
    },
  },
  {
    id: 4,
    titulo: 'Falta información: pregunta de seguimiento y completado',
    capacidad: 'slot filling con estado conversacional (collecting)',
    async ejecutar(h, registrar) {
      h.nlu.encolar(faltaDato({ title: 'Preparar la propuesta' }, ['start'], '¿Para qué día y a qué hora?'));
      const pregunta = await turno(h, registrar, 'Recuérdame preparar la propuesta');
      assert.equal(pregunta, '¿Para qué día y a qué hora?');
      assert.equal((await proximos(h)).length, 0, 'no crea nada hasta tener la hora');

      const inicio = enDias(1, 8);
      h.nlu.encolar((input) => {
        // El NLU recibe la intención pendiente para fusionar la respuesta.
        assert.deepEqual(input.pendingIntent, { type: 'create_event', draft: { title: 'Preparar la propuesta' } });
        assert.equal(input.pendingQuestion, '¿Para qué día y a qué hora?');
        return crear({ title: 'Preparar la propuesta', start: inicio.toISO()! });
      });
      const respuesta = await turno(h, registrar, 'mañana a las 8');
      assert.match(respuesta, /Listo, agendado/);
      registrar('sistema', 'El NLU recibió la intención pendiente y la pregunta previa (estado "collecting")');

      const [evento] = await proximos(h);
      assert.equal(evento.title, 'Preparar la propuesta');
      assert.equal(DateTime.fromISO(evento.start).toMillis(), inicio.toMillis());
    },
  },
  {
    id: 5,
    titulo: 'Mover un evento por referencia en lenguaje natural',
    capacidad: 'update_event + findMatching + reprogramación del recordatorio',
    async ejecutar(h, registrar) {
      const miercoles = proximo(3, 9);
      h.nlu.encolar(crear({ title: 'Junta con Carlos', start: miercoles.toISO()!, reminderMinutesBefore: 15 }));
      await turno(h, registrar, 'Agenda junta con Carlos el miércoles a las 9 y recuérdame 15 minutos antes');

      const nuevo = proximo(5, 12, miercoles); // el viernes siguiente
      h.nlu.encolar(mover({ titleQuery: 'la junta con Carlos' }, { start: nuevo.toISO()! }));
      const respuesta = await turno(h, registrar, 'Mueve la junta con Carlos al viernes a las 12');
      assert.match(respuesta, /Actualizado/);

      const [evento] = await proximos(h);
      assert.equal(DateTime.fromISO(evento.start).toMillis(), nuevo.toMillis());
      assert.equal(evento.reminderMinutesBefore, 15, 'conserva el recordatorio');
      registrar('sistema', `Reprogramado a ${DateTime.fromISO(evento.start).setZone(TZ).toFormat('ccc HH:mm')} con su recordatorio de 15 min`);
    },
  },
  {
    id: 6,
    titulo: 'Varios candidatos: lista numerada y elección',
    capacidad: 'desambiguación (estado choosing)',
    async ejecutar(h, registrar) {
      const miercoles = proximo(3, 10);
      h.nlu.encolar(crear({ title: 'Junta con Carlos', start: miercoles.toISO()! }));
      await turno(h, registrar, 'Agenda junta con Carlos el miércoles a las 10');
      h.nlu.encolar(crear({ title: 'Junta con Laura', start: miercoles.set({ hour: 16 }).toISO()! }));
      await turno(h, registrar, 'Agenda junta con Laura el miércoles a las 4');

      const nuevo = miercoles.set({ hour: 12 });
      h.nlu.encolar(mover({ titleQuery: 'la junta' }, { start: nuevo.toISO()! }));
      const lista = await turno(h, registrar, 'Mueve la junta a las 12');
      assert.match(lista, /¿A cuál de estos te refieres\?/);
      assert.match(lista, /1\. .*Junta con Carlos/);
      assert.match(lista, /2\. .*Junta con Laura/);
      assert.match(lista, /Responde con el número/);

      // La elección numérica se resuelve sin pasar por el NLU.
      const entradasAntes = h.nlu.entradas.length;
      const respuesta = await turno(h, registrar, '1');
      assert.match(respuesta, /Actualizado/);
      assert.equal(h.nlu.entradas.length, entradasAntes, 'la elección no consume una llamada al NLU');

      const eventos = await proximos(h);
      const carlos = eventos.find((e) => e.title === 'Junta con Carlos')!;
      const laura = eventos.find((e) => e.title === 'Junta con Laura')!;
      assert.equal(DateTime.fromISO(carlos.start).toMillis(), nuevo.toMillis());
      assert.equal(DateTime.fromISO(laura.start).toMillis(), miercoles.set({ hour: 16 }).toMillis(), 'la otra junta no se toca');
    },
  },
  {
    id: 7,
    titulo: 'Cancelar solo tras confirmación explícita',
    capacidad: 'cancel_event con confirmación (sí/no) — acción destructiva',
    async ejecutar(h, registrar) {
      const manana = enDias(1, 14);
      h.nlu.encolar(crear({ title: 'Comida con Ana', start: manana.toISO()! }));
      await turno(h, registrar, 'Agenda comida con Ana mañana a las 2');

      h.nlu.encolar(cancelar({ titleQuery: 'mi comida', date: manana.toISODate()! }));
      const pregunta = await turno(h, registrar, 'Cancela mi comida de mañana');
      assert.match(pregunta, /¿Confirmas que cancelo esto\?/);
      assert.match(pregunta, /Comida con Ana/);

      const arrepentido = await turno(h, registrar, 'no');
      assert.match(arrepentido, /lo dejo como está/);
      assert.equal((await proximos(h)).length, 1, 'sigue en la agenda tras responder "no"');

      h.nlu.encolar(cancelar({ titleQuery: 'la comida con Ana' }));
      const otraVez = await turno(h, registrar, 'Ahora sí, cancela la comida con Ana');
      assert.match(otraVez, /¿Confirmas que cancelo esto\?/);
      const hecho = await turno(h, registrar, 'sí');
      assert.match(hecho, /Cancelado/);
      assert.equal((await proximos(h)).length, 0);
      registrar('sistema', 'El evento queda con status "cancelled" y desaparece de la agenda');
    },
  },
  {
    id: 8,
    titulo: 'Recordatorio 30 minutos antes y su entrega',
    capacidad: 'add_reminder sobre el último evento + callback de Cloud Tasks',
    async ejecutar(h, registrar) {
      const inicio = proximo(4, 10); // jueves
      h.nlu.encolar(crear({ title: 'Presentación', start: inicio.toISO()!, location: 'Polanco' }));
      await turno(h, registrar, 'Agéndame una presentación el jueves a las 10 en Polanco');

      h.nlu.encolar(recordar(null, 30));
      const respuesta = await turno(h, registrar, 'Ponme recordatorio 30 minutos antes');
      assert.match(respuesta, /30 minutos antes/);
      const [evento] = await proximos(h);
      assert.equal(evento.reminderMinutesBefore, 30, 'se aplica al último evento mencionado');

      // Cloud Tasks llama de vuelta en el momento programado.
      const at = DateTime.fromISO(evento.start).minus({ minutes: 30 }).toUTC().toISO()!;
      assert.equal(await h.dispararRecordatorio({ eventId: evento.id, userId: USUARIO, at }), 204);
      const aviso = await h.whatsapp.siguiente();
      registrar('sistema', 'Cloud Tasks -> POST /internal/reminders/dispatch');
      registrar('asistente', aviso);
      assert.match(aviso, /🔔 Recordatorio/);
      assert.match(aviso, /Presentación/);
      assert.match(aviso, /Polanco/);

      // Tarea obsoleta (el evento se movió): se descarta sin avisar al usuario.
      const viejo = DateTime.fromISO(evento.start).minus({ minutes: 90 }).toUTC().toISO()!;
      assert.equal(await h.dispararRecordatorio({ eventId: evento.id, userId: USUARIO, at: viejo }), 204);
      assert.ok(await h.whatsapp.silencioDurante(150), 'la tarea obsoleta no genera mensaje');
      registrar('sistema', 'Tarea obsoleta descartada (no se envía nada) y sin token interno -> 401');

      assert.equal(await h.dispararRecordatorio({ eventId: evento.id, userId: USUARIO, at }, 'token-malo'), 401);
    },
  },
  {
    id: 9,
    titulo: 'Nota de voz (y un tipo no soportado)',
    capacidad: 'descarga de audio + transcripción + mensaje no soportado',
    async ejecutar(h, registrar) {
      const inicio = proximo(2, 9); // martes
      h.transcriptor.texto = 'Agéndame el dentista el martes a las 9';
      h.nlu.encolar(crear({ title: 'Dentista', start: inicio.toISO()! }));

      registrar('usuario', '🎤 nota de voz (audio/ogg): "Agéndame el dentista el martes a las 9"');
      const respuesta = await h.nota('media-voz-1');
      registrar('asistente', respuesta);
      assert.match(respuesta, /Listo, agendado/);
      assert.deepEqual(h.whatsapp.mediaDescargados, ['media-voz-1'], 'se descargó el audio de Meta');
      assert.equal(h.transcriptor.llamadas[0].languageCode, 'es-MX');
      assert.equal(h.nlu.entradas[0].text, 'Agéndame el dentista el martes a las 9', 'el NLU recibe la transcripción');

      const [evento] = await proximos(h);
      assert.equal(evento.title, 'Dentista');
      registrar('sistema', `Audio -> transcripción (es-MX) -> intención -> evento "${evento.title}"`);

      registrar('usuario', '🖼 imagen');
      const noSoportado = await h.imagen();
      registrar('asistente', noSoportado);
      assert.match(noSoportado, /solo puedo procesar mensajes de texto y notas de voz/);
    },
  },
  {
    id: 10,
    titulo: 'Bloquear tiempo y ver la web actualizarse en vivo',
    capacidad: 'durationMinutes + notificación SSE a la web',
    async ejecutar(h, registrar) {
      const sse = await h.escucharSse();
      registrar('sistema', 'La web abre /api/stream (SSE) y recibe "connected"');

      const inicio = enDias(1, 16);
      h.nlu.encolar(crear({ title: 'Preparar slides', start: inicio.toISO()!, durationMinutes: 120 }));
      const respuesta = await turno(h, registrar, 'Bloquéame 2 horas mañana a las 4 para preparar slides');
      assert.match(respuesta, /Listo, agendado/);
      assert.match(respuesta, /hasta/);

      const [evento] = await proximos(h);
      const minutos = DateTime.fromISO(evento.end!).diff(DateTime.fromISO(evento.start), 'minutes').minutes;
      assert.equal(minutos, 120, 'el bloque dura 2 horas');

      assert.ok(await sse.esperarEvento('agenda_changed'), 'la web recibe agenda_changed');
      registrar('sistema', `SSE -> ${sse.eventos.join(', ')} (la web recarga y muestra el bloque de ${minutos} min)`);
      sse.cerrar();
    },
  },
];

/** Ejecuta un caso con su propio harness aislado y devuelve la transcripción. */
export async function correrCaso(caso: Caso): Promise<Paso[]> {
  const h = await iniciarHarness();
  const pasos: Paso[] = [];
  try {
    await caso.ejecutar(h, (actor, texto) => pasos.push({ actor, texto }));
    return pasos;
  } finally {
    await h.cerrar();
  }
}
