import type { ReminderScheduler } from '../../core/ports/reminder-scheduler.js';

export type ReminderDispatch = (eventId: string, userId: string, atUtc: string) => Promise<void>;

/**
 * Scheduler en memoria (setTimeout) para desarrollo local.
 * En producción se usa Cloud Tasks: los timers no sobreviven reinicios.
 */
export class InProcessScheduler implements ReminderScheduler {
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly dispatch: ReminderDispatch) {}

  async schedule(eventId: string, userId: string, atUtc: string): Promise<void> {
    await this.cancel(eventId);
    const delay = Date.parse(atUtc) - Date.now();
    if (delay <= 0 || delay > 2 ** 31 - 1) return;
    const timer = setTimeout(() => {
      this.timers.delete(eventId);
      this.dispatch(eventId, userId, atUtc).catch((err) =>
        console.error('Error despachando recordatorio', err),
      );
    }, delay);
    this.timers.set(eventId, timer);
  }

  async cancel(eventId: string): Promise<void> {
    const timer = this.timers.get(eventId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(eventId);
    }
  }
}
