import { DateTime } from 'luxon';
import type { EventRepository } from '../ports/event-repository.js';
import type { MessagingProvider } from '../ports/messaging-provider.js';
import { formatDateTime } from './replies.js';

export type ReminderDispatcher = (eventId: string, userId: string, atUtc: string) => Promise<void>;

/**
 * Entrega de recordatorios. Valida contra el estado actual del evento antes
 * de enviar: si el evento se canceló, se movió o cambió el recordatorio,
 * la tarea programada se descarta silenciosamente.
 */
export function createReminderDispatcher(
  events: EventRepository,
  messaging: MessagingProvider,
): ReminderDispatcher {
  return async (eventId, userId, atUtc) => {
    const event = await events.getById(eventId);
    if (!event || event.status !== 'confirmed' || event.reminderMinutesBefore == null) return;
    if (event.userId !== userId) return;

    const expected = DateTime.fromISO(event.start)
      .minus({ minutes: event.reminderMinutesBefore })
      .toUTC()
      .toMillis();
    const scheduled = DateTime.fromISO(atUtc).toUTC().toMillis();
    if (Math.abs(expected - scheduled) > 60_000) return; // tarea obsoleta

    const when = formatDateTime(event.start, event.timezone);
    const where = event.location ? ` en ${event.location}` : '';
    await messaging.sendText(
      userId,
      `🔔 Recordatorio: *${event.title}* ${when}${where} (en ${event.reminderMinutesBefore} min).`,
    );
  };
}
