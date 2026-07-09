import { Firestore } from '@google-cloud/firestore';
import type { Conversation } from '../../core/domain/conversation.js';
import type { ConversationStore } from '../../core/ports/conversation-store.js';

/** Estado de conversación sobre Firestore (un documento por usuario). */
export class FirestoreConversationStore implements ConversationStore {
  private readonly collection;

  constructor(firestore: Firestore, collectionName = 'conversations') {
    this.collection = firestore.collection(collectionName);
  }

  async get(userId: string): Promise<Conversation | null> {
    const doc = await this.collection.doc(userId).get();
    return doc.exists ? (doc.data() as Conversation) : null;
  }

  async save(conversation: Conversation): Promise<void> {
    await this.collection.doc(conversation.userId).set(conversation);
  }
}
