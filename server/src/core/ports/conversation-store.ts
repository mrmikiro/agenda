import type { Conversation } from '../domain/conversation.js';

/**
 * Puerto para el estado de conversación por usuario.
 * Implementaciones: Firestore (producción), memoria (dev/tests).
 */
export interface ConversationStore {
  get(userId: string): Promise<Conversation | null>;
  save(conversation: Conversation): Promise<void>;
}
