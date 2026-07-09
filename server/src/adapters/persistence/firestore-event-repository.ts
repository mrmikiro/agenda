import { Firestore } from '@google-cloud/firestore';
import type { AgendaEvent } from '../../core/domain/event.js';
import type { EventRepository } from '../../core/ports/event-repository.js';

/**
 * Repositorio de eventos sobre Firestore.
 * Requiere un índice compuesto: events(userId ASC, status ASC, start ASC).
 */
export class FirestoreEventRepository implements EventRepository {
  private readonly collection;

  constructor(firestore: Firestore, collectionName = 'events') {
    this.collection = firestore.collection(collectionName);
  }

  async save(event: AgendaEvent): Promise<void> {
    await this.collection.doc(event.id).set(event);
  }

  async getById(id: string): Promise<AgendaEvent | null> {
    const doc = await this.collection.doc(id).get();
    return doc.exists ? (doc.data() as AgendaEvent) : null;
  }

  async listBetween(userId: string, fromUtc: string, toUtc: string): Promise<AgendaEvent[]> {
    const snapshot = await this.collection
      .where('userId', '==', userId)
      .where('status', '==', 'confirmed')
      .where('start', '>=', fromUtc)
      .where('start', '<', toUtc)
      .orderBy('start', 'asc')
      .get();
    return snapshot.docs.map((d) => d.data() as AgendaEvent);
  }

  async listUpcoming(userId: string, fromUtc: string, limit = 25): Promise<AgendaEvent[]> {
    const snapshot = await this.collection
      .where('userId', '==', userId)
      .where('status', '==', 'confirmed')
      .where('start', '>=', fromUtc)
      .orderBy('start', 'asc')
      .limit(limit)
      .get();
    return snapshot.docs.map((d) => d.data() as AgendaEvent);
  }
}
