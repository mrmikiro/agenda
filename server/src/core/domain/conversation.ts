import type { EventDraft, Intent } from './intent.js';

/**
 * Estado de conversación por usuario. Modela los flujos de varios turnos:
 * - collecting: falta información para completar una intención.
 * - choosing: hubo varios eventos candidatos; esperamos que elija uno (número).
 * - confirming_cancel: esperamos "sí"/"no" antes de cancelar.
 */
export type ConversationState =
  | { kind: 'idle' }
  | { kind: 'collecting'; intent: Intent; question: string }
  | {
      kind: 'choosing';
      action: 'update' | 'cancel' | 'add_reminder';
      candidateIds: string[];
      changes?: EventDraft;
      minutesBefore?: number | null;
      question: string;
    }
  | { kind: 'confirming_cancel'; eventId: string };

export interface Conversation {
  userId: string;
  state: ConversationState;
  /** Último evento creado/modificado; ancla para "ponme recordatorio 30 min antes". */
  lastEventId: string | null;
  updatedAt: string;
}

export function idleConversation(userId: string): Conversation {
  return { userId, state: { kind: 'idle' }, lastEventId: null, updatedAt: new Date().toISOString() };
}
