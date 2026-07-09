import { describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import { AgendaService } from '../src/core/services/agenda-service.js';
import { MessageHandler } from '../src/core/services/message-handler.js';
import { MemoryEventRepository } from '../src/adapters/persistence/memory-event-repository.js';
import { MemoryConversationStore } from '../src/adapters/persistence/memory-conversation-store.js';
import { MockTranscriber } from '../src/adapters/transcription/mock-transcriber.js';
import type { NluInput, NluResult } from '../src/core/domain/intent.js';
import type { MessagingProvider } from '../src/core/ports/messaging-provider.js';
import type { NluProvider } from '../src/core/ports/nlu-provider.js';
import type { ReminderScheduler } from '../src/core/ports/reminder-scheduler.js';

const TZ = 'America/Mexico_City';

/** NLU falso con respuestas encoladas; registra las entradas que recibe. */
class FakeNlu implements NluProvider {
  inputs: NluInput[] = [];
  private queue: NluResult[] = [];
  enqueue(result: NluResult) {
    this.queue.push(result);
  }
  async interpret(input: NluInput): Promise<NluResult> {
    this.inputs.push(input);
    const next = this.queue.shift();
    if (!next) throw new Error('FakeNlu sin respuestas encoladas');
    return next;
  }
}

class CaptureMessaging implements MessagingProvider {
  sent: Array<{ to: string; message: string }> = [];
  async sendText(to: string, message: string): Promise<void> {
    this.sent.push({ to, message });
  }
}

const noopScheduler: ReminderScheduler = {
  schedule: async () => {},
  cancel: async () => {},
};

function setup() {
  const repo = new MemoryEventRepository();
  const agenda = new AgendaService(repo, noopScheduler);
  const nlu = new FakeNlu();
  const messaging = new CaptureMessaging();
  const conversations = new MemoryConversationStore();
  const handler = new MessageHandler({
    agenda,
    nlu,
    messaging,
    transcriber: new MockTranscriber(),
    conversations,
    defaultTimezone: TZ,
  });
  return { repo, agenda, nlu, messaging, conversations, handler };
}

function inAWeekAt(hour: number): string {
  return DateTime.now().setZone(TZ).plus({ days: 7 }).set({ hour, minute: 0, second: 0, millisecond: 0 }).toISO()!;
}

describe('MessageHandler', () => {
  it('pide la información faltante y completa la creación en el siguiente turno', async () => {
    const { handler, nlu, agenda } = setup();

    // Turno 1: falta la fecha/hora.
    nlu.enqueue({
      intent: { type: 'create_event', draft: { title: 'Preparar la propuesta' } },
      missingFields: ['start'],
      clarifyingQuestion: '¿Para qué día y a qué hora?',
    });
    const reply1 = await handler.process('u1', 'Recuérdame preparar la propuesta');
    expect(reply1).toBe('¿Para qué día y a qué hora?');

    // Turno 2: el NLU recibe la intención pendiente y devuelve la fusionada.
    const start = inAWeekAt(8);
    nlu.enqueue({
      intent: { type: 'create_event', draft: { title: 'Preparar la propuesta', start } },
      missingFields: [],
      clarifyingQuestion: null,
    });
    const reply2 = await handler.process('u1', 'mañana a las 8');
    expect(nlu.inputs[1].pendingIntent).toEqual({
      type: 'create_event',
      draft: { title: 'Preparar la propuesta' },
    });
    expect(reply2).toContain('Listo, agendado');
    expect(await agenda.listUpcoming('u1')).toHaveLength(1);
  });

  it('consulta la agenda del día', async () => {
    const { handler, nlu, agenda } = setup();
    const start = DateTime.now().setZone(TZ).plus({ hours: 2 }).toISO()!;
    await agenda.create({ userId: 'u1', title: 'Demo con cliente', start, timezone: TZ, source: 'whatsapp' });

    const now = DateTime.now().setZone(TZ);
    nlu.enqueue({
      intent: {
        type: 'query_agenda',
        range: { from: now.startOf('day').toISO()!, to: now.endOf('day').toISO()! },
        label: 'Hoy',
      },
      missingFields: [],
      clarifyingQuestion: null,
    });
    const reply = await handler.process('u1', '¿Qué tengo hoy?');
    expect(reply).toContain('Hoy:');
    expect(reply).toContain('Demo con cliente');
  });

  it('cancela solo tras confirmación explícita', async () => {
    const { handler, nlu, agenda } = setup();
    const event = await agenda.create({
      userId: 'u1',
      title: 'Comida con Ana',
      start: inAWeekAt(14),
      timezone: TZ,
      source: 'whatsapp',
    });

    nlu.enqueue({
      intent: { type: 'cancel_event', ref: { titleQuery: 'comida con ana' } },
      missingFields: [],
      clarifyingQuestion: null,
    });
    const ask = await handler.process('u1', 'Cancela mi comida con Ana');
    expect(ask).toContain('¿Confirmas que cancelo esto?');
    expect((await agenda.getById(event.id))!.status).toBe('confirmed');

    const done = await handler.process('u1', 'sí');
    expect(done).toContain('Cancelado');
    expect((await agenda.getById(event.id))!.status).toBe('cancelled');
  });

  it('desambigua entre varios candidatos con una lista numerada', async () => {
    const { handler, nlu, agenda } = setup();
    await agenda.create({ userId: 'u1', title: 'Junta con Carlos', start: inAWeekAt(10), timezone: TZ, source: 'whatsapp' });
    await agenda.create({ userId: 'u1', title: 'Junta con Laura', start: inAWeekAt(16), timezone: TZ, source: 'whatsapp' });

    const newStart = inAWeekAt(12);
    nlu.enqueue({
      intent: { type: 'update_event', ref: { titleQuery: 'junta' }, changes: { start: newStart } },
      missingFields: [],
      clarifyingQuestion: null,
    });
    const ask = await handler.process('u1', 'Mueve la junta a las 12');
    expect(ask).toContain('1.');
    expect(ask).toContain('2.');
    expect(ask).toContain('Responde con el número');

    const done = await handler.process('u1', '1');
    expect(done).toContain('Actualizado');
    const events = await agenda.listUpcoming('u1');
    const moved = events.find((e) => e.title === 'Junta con Carlos')!;
    expect(DateTime.fromISO(moved.start).toMillis()).toBe(DateTime.fromISO(newStart).toMillis());
  });

  it('aplica el recordatorio al último evento mencionado', async () => {
    const { handler, nlu, agenda } = setup();
    const start = inAWeekAt(10);
    nlu.enqueue({
      intent: { type: 'create_event', draft: { title: 'Presentación', start } },
      missingFields: [],
      clarifyingQuestion: null,
    });
    await handler.process('u1', 'Agéndame una presentación el jueves a las 10');

    nlu.enqueue({
      intent: { type: 'add_reminder', ref: null, minutesBefore: 30 },
      missingFields: [],
      clarifyingQuestion: null,
    });
    const reply = await handler.process('u1', 'Ponme recordatorio 30 minutos antes');
    expect(reply).toContain('30 minutos antes');
    const [event] = await agenda.listUpcoming('u1');
    expect(event.reminderMinutesBefore).toBe(30);
  });
});
