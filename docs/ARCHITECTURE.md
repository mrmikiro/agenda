# Arquitectura — Agenda WhatsApp Assistant

## Objetivo

Asistente de agenda que entiende mensajes de texto y notas de voz por WhatsApp,
mantiene un calendario como fuente de verdad y lo refleja en una web casi en
tiempo real. Diseñado cloud-native para Google Cloud, con el primer entregable
como MVP funcional.

## Vista general

```
Usuario WhatsApp
      │  (webhook Meta Cloud API)
      ▼
┌─────────────────────────────────────────────────────────┐
│ Cloud Run: servicio "agenda" (Node 20 / TypeScript)     │
│                                                         │
│  api/            adapters/                core/         │
│  ├ webhook  ───► MessagingProvider ─┐     domain        │
│  ├ eventos       (WhatsApp Cloud)   │     ports         │
│  ├ SSE           NluProvider        ├──►  services      │
│  └ interno       (Anthropic Claude) │     · MessageHandler
│                  TranscriptionProv. │     · AgendaService
│                  (Google STT)       │     · ReminderDispatcher
│                  EventRepository ◄──┘
│                  (Firestore)
│                  ReminderScheduler
│                  (Cloud Tasks) ──────────┐
└──────────────────────────────────────────┼──────────────┘
      ▲                                    │ POST /internal/reminders/dispatch
      │ REST + SSE                         ▼ (en el momento programado)
   Web (React/Vite)                  Cloud Tasks queue
```

## Decisiones técnicas

| Tema | Decisión | Razón |
|---|---|---|
| Runtime | **Cloud Run** (un solo servicio: webhook + API + web estática) | Escala a cero, HTTPS gestionado, un deploy. Se puede partir en servicios cuando crezca. |
| Fuente de verdad | **Firestore** (colección `events`) | Serverless, latencia baja, listeners nativos para tiempo real futuro. **Google Calendar no es la fuente de verdad**: evita el OAuth por usuario en el MVP; queda como adaptador de sincronización futuro detrás del mismo puerto `EventRepository`. |
| NLU | **Anthropic Claude** (`claude-opus-4-8`, salida estructurada JSON Schema, effort `low`) | Extracción de intención + fechas relativas en español con regla dura de "no inventar". El puerto `NluProvider` permite cambiar a OpenAI u otro. Adaptador `rules` para dev sin API key. |
| Voz | **Google Speech-to-Text** detrás de `TranscriptionProvider`; `MockTranscriber` para dev | Las notas de WhatsApp llegan como OGG/Opus, soportado directo por STT. |
| Recordatorios | **Cloud Tasks** con callback HTTP firmado (`X-Internal-Token`) | Durable (sobrevive reinicios), reintentos con backoff. Las tareas no se borran al reprogramar: el dispatcher valida contra el estado actual del evento y descarta tareas obsoletas (los nombres de tarea de Cloud Tasks no son reutilizables). En dev: timers en memoria. |
| Tiempo real web | **SSE** + polling de respaldo | Simple, sin dependencias. Con varias instancias de Cloud Run se sustituye el `RealtimeHub` en memoria por listeners de Firestore o Pub/Sub sin cambiar el contrato SSE hacia la web. |
| Mensajería | **WhatsApp Cloud API** (Meta) detrás de `MessagingProvider` | Interfaz `sendText/sendTemplate/downloadMedia` exactamente como pide el producto; Twilio/MessageBird = otra implementación. |
| Secretos | **Secret Manager** inyectado como env vars en Cloud Run | Nada de credenciales en el repo. |

## Arquitectura hexagonal

El núcleo (`server/src/core`) no importa nada de `adapters/` ni SDKs externos:

- **Puertos** (`core/ports`): `MessagingProvider`, `NluProvider`, `EventRepository`,
  `TranscriptionProvider`, `ReminderScheduler`, `ConversationStore`.
- **Servicios** (`core/services`):
  - `MessageHandler`: orquesta el turno — transcribe audio si aplica, resuelve el
    estado de conversación, llama al NLU y ejecuta el caso de uso.
  - `AgendaService`: crear/consultar/mover/cancelar eventos y sincronizar
    recordatorios; emite notificaciones de cambio para el tiempo real.
  - `ReminderDispatcher`: entrega del recordatorio validando contra el estado
    actual (idempotente frente a tareas obsoletas).
- **Composition root** (`container.ts`): elige adaptadores por variables de
  entorno (`MESSAGING_PROVIDER`, `NLU_PROVIDER`, `PERSISTENCE`, `TRANSCRIBER`,
  `SCHEDULER`). Cambiar de proveedor = cambiar una env var + implementar un puerto.

## Flujo de un mensaje

1. Meta llama `POST /webhooks/whatsapp` (firma HMAC opcional con app secret).
   Respondemos `200` de inmediato y procesamos en segundo plano.
2. `MessageHandler.extractText`: texto directo, o descarga del audio
   (`downloadMedia`) + transcripción (`TranscriptionProvider`).
3. Estados sin NLU: si esperábamos una **elección numérica** (desambiguación) o
   una **confirmación sí/no** (cancelación), se resuelven aquí.
4. NLU (`NluProvider.interpret`) recibe el texto, el "ahora" con zona horaria y
   la **intención pendiente** si estamos completando datos de un turno anterior;
   devuelve intención estructurada + campos faltantes + pregunta concreta.
5. Dispatch por intención:
   - `create_event`: si falta título u hora → guarda estado `collecting` y
     pregunta. Si está completo → crea y confirma.
   - `query_agenda`: lista eventos del rango.
   - `update_event` / `cancel_event` / `add_reminder`: resuelven la referencia
     ("la junta con Carlos") con `AgendaService.findMatching`; 0 resultados →
     aviso, 1 → acción (cancelar pide confirmación), varios → lista numerada.
6. Toda mutación pasa por `AgendaService`, que persiste, sincroniza el
   recordatorio en Cloud Tasks y notifica al hub SSE.

## Manejo de estado conversacional

`ConversationStore` guarda por usuario un estado pequeño y explícito:

- `idle` — sin flujo pendiente.
- `collecting` — intención incompleta + pregunta hecha (el NLU fusiona la
  respuesta con la intención pendiente).
- `choosing` — lista numerada enviada; guarda ids candidatos y la acción.
- `confirming_cancel` — esperando "sí/no" antes de borrar (principio: las
  acciones destructivas se confirman).

Cualquier respuesta que no encaje con el estado rompe el flujo con gracia y se
reinterpreta como mensaje nuevo.

## Pruebas

- **Núcleo** (`server/test/agenda-service.test.ts`, `message-handler.test.ts`):
  casos de uso y conversación con dobles en los puertos.
- **Los 10 casos** (`server/test/casos/`): los diez casos de uso del MVP de
  extremo a extremo sobre la app real —webhook de Meta firmado, rutas HTTP,
  SSE y callback de recordatorios—; solo se doblan los bordes con credenciales
  (`NluProvider`, `MessagingProvider`, `TranscriptionProvider`), inyectados con
  el parámetro `overrides` de `buildContainer`. `npm test` los verifica y
  `npm run casos` los imprime como conversación.

## Zona horaria

- Los eventos se **almacenan en UTC**; cada evento guarda la `timezone` del
  usuario para presentación.
- El NLU produce fechas ISO con el offset del usuario, tomando como referencia
  el "ahora" en su zona (clave para "mañana", "el jueves").
- MVP: una zona por despliegue (`DEFAULT_TIMEZONE`). El modelo de datos ya
  soporta zona por usuario; falta solo el registro de preferencia.

## Seguridad (MVP → producción)

| Superficie | MVP | Producción |
|---|---|---|
| Webhook Meta | Verify token + firma HMAC (`WHATSAPP_APP_SECRET`) | Igual |
| Callback Cloud Tasks | Token compartido `X-Internal-Token` | OIDC de service account (Cloud Tasks lo soporta nativo) |
| API web | `X-Api-Key` opcional + userId explícito | Firebase Auth / Identity Platform; userId derivado del token, vinculación número↔cuenta |
| Secretos | Env vars | Secret Manager (ya contemplado en deploy) |

## Evolución prevista

- **Google Calendar**: adaptador `GoogleCalendarRepository` (o sync
  bidireccional) detrás de `EventRepository` cuando haya OAuth por usuario.
- **Multi-instancia**: sustituir `RealtimeHub` por Firestore listeners
  (`onSnapshot` desde la web con Firebase Auth) — el diseño ya aísla ese punto.
- **Multiusuario real en la web**: login + mapeo teléfono↔usuario.
- **NLU**: few-shots por dominio y memoria de preferencias (duración por
  defecto, recordatorio por defecto).
