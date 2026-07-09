import { DateTime } from 'luxon';
import type { AgendaEvent } from '../domain/event.js';

/** Formateo de respuestas en español para WhatsApp. */

export function formatDateTime(isoUtc: string, timezone: string): string {
  return DateTime.fromISO(isoUtc)
    .setZone(timezone)
    .setLocale('es')
    .toFormat("ccc d 'de' LLL, HH:mm");
}

export function formatEventLine(event: AgendaEvent): string {
  const when = formatDateTime(event.start, event.timezone);
  const where = event.location ? ` — ${event.location}` : '';
  return `${when} · ${event.title}${where}`;
}

export function formatEventDetail(event: AgendaEvent): string {
  const lines = [`*${event.title}*`, `🗓 ${formatDateTime(event.start, event.timezone)}`];
  if (event.end) lines.push(`⏱ hasta ${formatDateTime(event.end, event.timezone)}`);
  if (event.location) lines.push(`📍 ${event.location}`);
  if (event.reminderMinutesBefore != null) {
    lines.push(`🔔 recordatorio ${event.reminderMinutesBefore} min antes`);
  }
  if (event.notes) lines.push(`📝 ${event.notes}`);
  return lines.join('\n');
}

export function formatEventList(events: AgendaEvent[], header: string): string {
  if (events.length === 0) return `${header}: no tienes nada agendado. 🎉`;
  const lines = events.map((e) => `• ${formatEventLine(e)}`);
  return `${header}:\n${lines.join('\n')}`;
}

export function formatChoiceList(events: AgendaEvent[], question: string): string {
  const lines = events.map((e, i) => `${i + 1}. ${formatEventLine(e)}`);
  return `${question}\n${lines.join('\n')}\n\nResponde con el número.`;
}
