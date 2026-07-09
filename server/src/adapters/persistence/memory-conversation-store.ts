import type { Conversation } from '../../core/domain/conversation.js';
import type { ConversationStore } from '../../core/ports/conversation-store.js';

/** Estado de conversación en memoria para desarrollo y tests. */
export class MemoryConversationStore implements ConversationStore {
  private readonly conversations = new Map<string, Conversation>();

  async get(userId: string): Promise<Conversation | null> {
    const conversation = this.conversations.get(userId);
    return conversation ? structuredClone(conversation) : null;
  }

  async save(conversation: Conversation): Promise<void> {
    this.conversations.set(conversation.userId, structuredClone(conversation));
  }
}
