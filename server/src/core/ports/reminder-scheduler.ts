/**
 * Puerto para programar recordatorios en el futuro.
 * Implementaciones: Cloud Tasks (producción), timers en memoria (dev).
 */
export interface ReminderScheduler {
  /** Programa (o reprograma) el recordatorio de un evento para `atUtc` (ISO 8601 UTC). */
  schedule(eventId: string, userId: string, atUtc: string): Promise<void>;
  /** Cancela el recordatorio del evento si existe. */
  cancel(eventId: string): Promise<void>;
}
