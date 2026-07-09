import type { AgendaEvent } from '../../core/domain/event.js';
import type { EventRepository } from '../../core/ports/event-repository.js';

/** Repositorio en memoria para desarrollo y tests. */
export class MemoryEventRepository implements EventRepository {
  private readonly events = new Map<string, AgendaEvent>();

  async save(event: AgendaEvent): Promise<void> {
    this.events.set(event.id, structuredClone(event));
  }

  async getById(id: string): Promise<AgendaEvent | null> {
    const event = this.events.get(id);
    return event ? structuredClone(event) : null;
  }

  async listBetween(userId: string, fromUtc: string, toUtc: string): Promise<AgendaEvent[]> {
    return [...this.events.values()]
      .filter(
        (e) =>
          e.userId === userId &&
          e.status === 'confirmed' &&
          e.start >= fromUtc &&
          e.start < toUtc,
      )
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((e) => structuredClone(e));
  }

  async listUpcoming(userId: string, fromUtc: string, limit = 25): Promise<AgendaEvent[]> {
    return [...this.events.values()]
      .filter((e) => e.userId === userId && e.status === 'confirmed' && e.start >= fromUtc)
      .sort((a, b) => a.start.localeCompare(b.start))
      .slice(0, limit)
      .map((e) => structuredClone(e));
  }
}
