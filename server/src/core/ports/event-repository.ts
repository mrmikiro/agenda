import type { AgendaEvent } from '../domain/event.js';

/**
 * Puerto de persistencia del calendario (fuente de verdad).
 * Implementaciones: Firestore (producción), memoria (dev/tests).
 * Un adaptador de Google Calendar puede implementarlo en el futuro.
 */
export interface EventRepository {
  save(event: AgendaEvent): Promise<void>;
  getById(id: string): Promise<AgendaEvent | null>;
  /** Eventos confirmados del usuario con start en [fromUtc, toUtc), ordenados por start. */
  listBetween(userId: string, fromUtc: string, toUtc: string): Promise<AgendaEvent[]>;
  /** Eventos confirmados futuros del usuario, ordenados por start. */
  listUpcoming(userId: string, fromUtc: string, limit?: number): Promise<AgendaEvent[]>;
}
