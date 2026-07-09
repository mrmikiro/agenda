import { DateTime } from 'luxon';
import type { Conversation } from '../domain/conversation.js';
import { idleConversation } from '../domain/conversation.js';
import type { EventDraft, EventReference, Intent } from '../domain/intent.js';
import type { ConversationStore } from '../ports/conversation-store.js';
import type { IncomingMessage, MessagingProvider } from '../ports/messaging-provider.js';
import type { NluProvider } from '../ports/nlu-provider.js';
import type { TranscriptionProvider } from '../ports/transcription-provider.js';
import { AgendaService } from './agenda-service.js';
import { formatChoiceList, formatEventDetail, formatEventList } from './replies.js';

// Se evalúan sobre el texto normalizado (minúsculas y sin acentos): "Sí" -> "si".
const YES = /^\s*(si|claro|confirmo|dale|ok(ey)?|va)\b/;
const NO = /^\s*(no|nel|mejor no|cancela eso)\b/;

function normalizeAnswer(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export interface MessageHandlerDeps {
  agenda: AgendaService;
  nlu: NluProvider;
  messaging: MessagingProvider;
  transcriber: TranscriptionProvider;
  conversations: ConversationStore;
  defaultTimezone: string;
}

/**
 * Orquestador: recibe un mensaje entrante ya normalizado, resuelve el estado
 * de conversación, interpreta la intención y ejecuta el caso de uso.
 */
export class MessageHandler {
  constructor(private readonly deps: MessageHandlerDeps) {}

  async handle(message: IncomingMessage): Promise<void> {
    const { messaging } = this.deps;
    try {
      const text = await this.extractText(message);
      if (text === null) {
        await messaging.sendText(
          message.from,
          'Por ahora solo puedo procesar mensajes de texto y notas de voz. 🙏',
        );
        return;
      }
      const reply = await this.process(message.from, text.trim());
      if (reply) await messaging.sendText(message.from, reply);
    } catch (err) {
      console.error('Error procesando mensaje', err);
      await messaging.sendText(
        message.from,
        'Ups, algo salió mal procesando tu mensaje. Inténtalo de nuevo en un momento.',
      );
    }
  }

  /** Procesa un texto y devuelve la respuesta (expuesto para tests). */
  async process(userId: string, text: string): Promise<string> {
    const { conversations, defaultTimezone } = this.deps;
    const timezone = defaultTimezone;
    const conversation = (await conversations.get(userId)) ?? idleConversation(userId);

    // Estados que se resuelven sin NLU: elección numérica y confirmación.
    if (conversation.state.kind === 'choosing') {
      const handled = await this.handleChoice(conversation, text, timezone);
      if (handled) return handled;
    }
    if (conversation.state.kind === 'confirming_cancel') {
      const handled = await this.handleCancelConfirmation(conversation, text);
      if (handled) return handled;
    }

    const now = DateTime.now().setZone(timezone).toISO()!;
    const pending =
      conversation.state.kind === 'collecting'
        ? { pendingIntent: conversation.state.intent, pendingQuestion: conversation.state.question }
        : {};
    const result = await this.deps.nlu.interpret({ text, now, timezone, ...pending });

    return this.dispatch(conversation, result.intent, result.missingFields, result.clarifyingQuestion, timezone);
  }

  private async dispatch(
    conversation: Conversation,
    intent: Intent,
    missingFields: string[],
    clarifyingQuestion: string | null,
    timezone: string,
  ): Promise<string> {
    switch (intent.type) {
      case 'create_event':
        return this.handleCreate(conversation, intent.draft, clarifyingQuestion, timezone);
      case 'query_agenda': {
        await this.saveState(conversation, { kind: 'idle' });
        const events = await this.deps.agenda.listBetween(
          conversation.userId,
          intent.range.from,
          intent.range.to,
        );
        return formatEventList(events, intent.label || 'Tu agenda');
      }
      case 'update_event':
        return this.handleUpdate(conversation, intent.ref, intent.changes, clarifyingQuestion, timezone);
      case 'cancel_event':
        return this.handleCancel(conversation, intent.ref, timezone);
      case 'add_reminder':
        return this.handleReminder(conversation, intent.ref, intent.minutesBefore, timezone);
      case 'small_talk':
        await this.saveState(conversation, { kind: 'idle' });
        return intent.reply ?? this.helpText();
      case 'unknown':
      default:
        await this.saveState(conversation, { kind: 'idle' });
        if (clarifyingQuestion) return clarifyingQuestion;
        return this.helpText();
    }
  }

  private async handleCreate(
    conversation: Conversation,
    draft: EventDraft,
    clarifyingQuestion: string | null,
    timezone: string,
  ): Promise<string> {
    const missing: string[] = [];
    if (!draft.title) missing.push('title');
    if (!draft.start) missing.push('start');
    if (missing.length > 0) {
      const question =
        clarifyingQuestion ??
        (missing.includes('start')
          ? `¿Para qué día y a qué hora agendo "${draft.title ?? 'el evento'}"?`
          : '¿Cómo se llama el evento que quieres agendar?');
      await this.saveState(conversation, {
        kind: 'collecting',
        intent: { type: 'create_event', draft },
        question,
      });
      return question;
    }
    const event = await this.deps.agenda.create({
      userId: conversation.userId,
      title: draft.title!,
      start: draft.start!,
      end: draft.end ?? null,
      durationMinutes: draft.durationMinutes ?? null,
      timezone,
      location: draft.location ?? null,
      notes: draft.notes ?? null,
      reminderMinutesBefore: draft.reminderMinutesBefore ?? null,
      source: 'whatsapp',
    });
    conversation.lastEventId = event.id;
    await this.saveState(conversation, { kind: 'idle' });
    return `Listo, agendado ✅\n\n${formatEventDetail(event)}`;
  }

  private async handleUpdate(
    conversation: Conversation,
    ref: EventReference,
    changes: EventDraft,
    clarifyingQuestion: string | null,
    timezone: string,
  ): Promise<string> {
    const hasChanges = Object.values(changes).some((v) => v !== undefined && v !== null);
    if (!hasChanges) {
      const question = clarifyingQuestion ?? '¿Qué quieres cambiar del evento (día, hora, lugar…)?';
      await this.saveState(conversation, {
        kind: 'collecting',
        intent: { type: 'update_event', ref, changes },
        question,
      });
      return question;
    }
    const matches = await this.deps.agenda.findMatching(conversation.userId, ref, timezone);
    if (matches.length === 0) {
      await this.saveState(conversation, { kind: 'idle' });
      return 'No encontré ningún evento próximo que coincida. ¿Me das más detalles?';
    }
    if (matches.length > 1) {
      const question = '¿A cuál de estos te refieres?';
      await this.saveState(conversation, {
        kind: 'choosing',
        action: 'update',
        candidateIds: matches.map((e) => e.id),
        changes,
        question,
      });
      return formatChoiceList(matches, question);
    }
    return this.applyUpdate(conversation, matches[0].id, changes);
  }

  private async applyUpdate(conversation: Conversation, eventId: string, changes: EventDraft): Promise<string> {
    const event = await this.deps.agenda.update(eventId, {
      title: changes.title,
      start: changes.start,
      end: changes.end,
      durationMinutes: changes.durationMinutes,
      location: changes.location,
      notes: changes.notes,
      reminderMinutesBefore: changes.reminderMinutesBefore,
    });
    conversation.lastEventId = event.id;
    await this.saveState(conversation, { kind: 'idle' });
    return `Actualizado ✅\n\n${formatEventDetail(event)}`;
  }

  private async handleCancel(
    conversation: Conversation,
    ref: EventReference,
    timezone: string,
  ): Promise<string> {
    const matches = await this.deps.agenda.findMatching(conversation.userId, ref, timezone);
    if (matches.length === 0) {
      await this.saveState(conversation, { kind: 'idle' });
      return 'No encontré ningún evento próximo que coincida con eso.';
    }
    if (matches.length > 1) {
      const question = '¿Cuál quieres cancelar?';
      await this.saveState(conversation, {
        kind: 'choosing',
        action: 'cancel',
        candidateIds: matches.map((e) => e.id),
        question,
      });
      return formatChoiceList(matches, question);
    }
    await this.saveState(conversation, { kind: 'confirming_cancel', eventId: matches[0].id });
    return `¿Confirmas que cancelo esto? (sí/no)\n\n${formatEventDetail(matches[0])}`;
  }

  private async handleReminder(
    conversation: Conversation,
    ref: EventReference | null,
    minutesBefore: number | null,
    timezone: string,
  ): Promise<string> {
    if (minutesBefore == null) {
      const question = '¿Cuántos minutos antes quieres el recordatorio?';
      await this.saveState(conversation, {
        kind: 'collecting',
        intent: { type: 'add_reminder', ref, minutesBefore: null },
        question,
      });
      return question;
    }
    // Sin referencia explícita, el recordatorio aplica al último evento mencionado.
    if (!ref || (!ref.titleQuery && !ref.date)) {
      if (conversation.lastEventId) {
        return this.applyReminder(conversation, conversation.lastEventId, minutesBefore);
      }
      await this.saveState(conversation, { kind: 'idle' });
      return '¿Para qué evento quieres el recordatorio?';
    }
    const matches = await this.deps.agenda.findMatching(conversation.userId, ref, timezone);
    if (matches.length === 0) {
      await this.saveState(conversation, { kind: 'idle' });
      return 'No encontré ningún evento próximo que coincida con eso.';
    }
    if (matches.length > 1) {
      const question = '¿Para cuál de estos pongo el recordatorio?';
      await this.saveState(conversation, {
        kind: 'choosing',
        action: 'add_reminder',
        candidateIds: matches.map((e) => e.id),
        minutesBefore,
        question,
      });
      return formatChoiceList(matches, question);
    }
    return this.applyReminder(conversation, matches[0].id, minutesBefore);
  }

  private async applyReminder(conversation: Conversation, eventId: string, minutesBefore: number): Promise<string> {
    const event = await this.deps.agenda.setReminder(eventId, minutesBefore);
    conversation.lastEventId = event.id;
    await this.saveState(conversation, { kind: 'idle' });
    return `Hecho, te aviso ${minutesBefore} minutos antes 🔔\n\n${formatEventDetail(event)}`;
  }

  /** Devuelve la respuesta si el texto resolvió la elección; null si hay que ir al NLU. */
  private async handleChoice(
    conversation: Conversation,
    text: string,
    _timezone: string,
  ): Promise<string | null> {
    if (conversation.state.kind !== 'choosing') return null;
    const state = conversation.state;
    const n = Number.parseInt(text.trim(), 10);
    if (!Number.isInteger(n) || n < 1 || n > state.candidateIds.length) {
      // No fue un número: abandonamos la elección y dejamos que el NLU interprete.
      await this.saveState(conversation, { kind: 'idle' });
      return null;
    }
    const eventId = state.candidateIds[n - 1];
    switch (state.action) {
      case 'update':
        return this.applyUpdate(conversation, eventId, state.changes ?? {});
      case 'add_reminder':
        return this.applyReminder(conversation, eventId, state.minutesBefore ?? 30);
      case 'cancel': {
        const event = await this.deps.agenda.getById(eventId);
        await this.saveState(conversation, { kind: 'confirming_cancel', eventId });
        return `¿Confirmas que cancelo esto? (sí/no)\n\n${event ? formatEventDetail(event) : ''}`;
      }
    }
  }

  private async handleCancelConfirmation(conversation: Conversation, text: string): Promise<string | null> {
    if (conversation.state.kind !== 'confirming_cancel') return null;
    const { eventId } = conversation.state;
    const answer = normalizeAnswer(text);
    if (YES.test(answer)) {
      const event = await this.deps.agenda.cancel(eventId);
      await this.saveState(conversation, { kind: 'idle' });
      return `Cancelado ✅ (${event.title})`;
    }
    if (NO.test(answer)) {
      await this.saveState(conversation, { kind: 'idle' });
      return 'De acuerdo, lo dejo como está. 👍';
    }
    // Respuesta ambigua: que el NLU interprete el mensaje como uno nuevo.
    await this.saveState(conversation, { kind: 'idle' });
    return null;
  }

  private async extractText(message: IncomingMessage): Promise<string | null> {
    if (message.type === 'text' && message.text) return message.text;
    if (message.type === 'audio' && message.mediaId) {
      if (!this.deps.messaging.downloadMedia) return null;
      const media = await this.deps.messaging.downloadMedia(message.mediaId);
      const transcript = await this.deps.transcriber.transcribe(media.data, media.mimeType, 'es-MX');
      return transcript || null;
    }
    return null;
  }

  private async saveState(conversation: Conversation, state: Conversation['state']): Promise<void> {
    conversation.state = state;
    conversation.updatedAt = new Date().toISOString();
    await this.deps.conversations.save(conversation);
  }

  private helpText(): string {
    return [
      'Soy tu asistente de agenda 🗓. Puedo:',
      '• Agendar: "Agrégame una reunión el jueves a las 10 en Polanco"',
      '• Consultar: "¿Qué tengo hoy?" / "¿Qué tengo esta semana?"',
      '• Mover: "Mueve la junta con Carlos al viernes a las 12"',
      '• Cancelar: "Cancela mi comida de mañana"',
      '• Recordar: "Ponme recordatorio 30 minutos antes"',
    ].join('\n');
  }
}
