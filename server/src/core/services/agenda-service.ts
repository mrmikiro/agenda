import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import type { AgendaEvent, EventChanges, NewEventInput } from '../domain/event.js';
import type { EventReference } from '../domain/intent.js';
import type { EventRepository } from '../ports/event-repository.js';
import type { ReminderScheduler } from '../ports/reminder-scheduler.js';

const STOPWORDS = new Set([
  'la', 'el', 'los', 'las', 'un', 'una', 'de', 'del', 'con', 'mi', 'mis', 'tu',
  'para', 'en', 'a', 'al', 'y', 'o', 'que', 'por', 'sobre', 'este', 'esta', 'ese', 'esa',
]);

function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function significantTokens(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9ñ]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function toUtcIso(iso: string, timezone: string): string {
  const dt = DateTime.fromISO(iso, { zone: timezone });
  if (!dt.isValid) throw new Error(`Fecha inválida: ${iso}`);
  return dt.toUTC().toISO()!;
}

/**
 * Casos de uso del calendario. Todas las mutaciones pasan por aquí, de modo
 * que los recordatorios y las notificaciones de tiempo real quedan siempre
 * sincronizados con la fuente de verdad (EventRepository).
 */
export class AgendaService {
  constructor(
    private readonly events: EventRepository,
    private readonly reminders: ReminderScheduler,
    private readonly onChange: (userId: string) => void = () => {},
  ) {}

  async create(input: NewEventInput): Promise<AgendaEvent> {
    const start = toUtcIso(input.start, input.timezone);
    let end = input.end ? toUtcIso(input.end, input.timezone) : null;
    if (!end && input.durationMinutes) {
      end = DateTime.fromISO(start).plus({ minutes: input.durationMinutes }).toUTC().toISO();
    }
    const now = new Date().toISOString();
    const event: AgendaEvent = {
      id: randomUUID(),
      userId: input.userId,
      title: input.title,
      start,
      end,
      timezone: input.timezone,
      location: input.location ?? null,
      notes: input.notes ?? null,
      status: 'confirmed',
      reminderMinutesBefore: input.reminderMinutesBefore ?? null,
      source: input.source,
      createdAt: now,
      updatedAt: now,
    };
    await this.events.save(event);
    await this.syncReminder(event);
    this.onChange(event.userId);
    return event;
  }

  async update(id: string, changes: EventChanges): Promise<AgendaEvent> {
    const event = await this.mustGet(id);
    if (changes.title !== undefined) event.title = changes.title;
    if (changes.start !== undefined) event.start = toUtcIso(changes.start, event.timezone);
    if (changes.end !== undefined) {
      event.end = changes.end ? toUtcIso(changes.end, event.timezone) : null;
    } else if (changes.durationMinutes) {
      event.end = DateTime.fromISO(event.start).plus({ minutes: changes.durationMinutes }).toUTC().toISO();
    }
    if (changes.location !== undefined) event.location = changes.location;
    if (changes.notes !== undefined) event.notes = changes.notes;
    if (changes.reminderMinutesBefore !== undefined) {
      event.reminderMinutesBefore = changes.reminderMinutesBefore;
    }
    event.updatedAt = new Date().toISOString();
    await this.events.save(event);
    await this.syncReminder(event);
    this.onChange(event.userId);
    return event;
  }

  async cancel(id: string): Promise<AgendaEvent> {
    const event = await this.mustGet(id);
    event.status = 'cancelled';
    event.updatedAt = new Date().toISOString();
    await this.events.save(event);
    await this.reminders.cancel(event.id);
    this.onChange(event.userId);
    return event;
  }

  async setReminder(id: string, minutesBefore: number): Promise<AgendaEvent> {
    return this.update(id, { reminderMinutesBefore: minutesBefore });
  }

  async getById(id: string): Promise<AgendaEvent | null> {
    return this.events.getById(id);
  }

  /** Eventos entre dos instantes expresados en ISO con offset (o UTC). */
  async listBetween(userId: string, fromIso: string, toIso: string): Promise<AgendaEvent[]> {
    const from = DateTime.fromISO(fromIso).toUTC().toISO()!;
    const to = DateTime.fromISO(toIso).toUTC().toISO()!;
    return this.events.listBetween(userId, from, to);
  }

  async listUpcoming(userId: string, limit = 25): Promise<AgendaEvent[]> {
    return this.events.listUpcoming(userId, new Date().toISOString(), limit);
  }

  /**
   * Resuelve una referencia en lenguaje natural ("la junta con Carlos",
   * "mi comida de mañana") contra los eventos próximos del usuario.
   */
  async findMatching(userId: string, ref: EventReference, timezone: string): Promise<AgendaEvent[]> {
    const candidates = await this.events.listUpcoming(userId, new Date().toISOString(), 50);
    let matches = candidates;
    if (ref.date) {
      matches = matches.filter(
        (e) => DateTime.fromISO(e.start).setZone(timezone).toISODate() === ref.date,
      );
    }
    if (ref.titleQuery) {
      const queryTokens = significantTokens(ref.titleQuery);
      if (queryTokens.length > 0) {
        const scored = matches
          .map((e) => {
            const title = normalize(e.title);
            const hits = queryTokens.filter((t) => title.includes(t)).length;
            return { e, hits };
          })
          .filter((s) => s.hits > 0)
          .sort((a, b) => b.hits - a.hits || a.e.start.localeCompare(b.e.start));
        // Si hay coincidencias fuertes, quédate solo con la mejor puntuación.
        const best = scored[0]?.hits ?? 0;
        matches = scored.filter((s) => s.hits === best).map((s) => s.e);
      }
    }
    return matches;
  }

  private async mustGet(id: string): Promise<AgendaEvent> {
    const event = await this.events.getById(id);
    if (!event) throw new Error(`Evento no encontrado: ${id}`);
    return event;
  }

  private async syncReminder(event: AgendaEvent): Promise<void> {
    if (event.status !== 'confirmed' || event.reminderMinutesBefore == null) {
      await this.reminders.cancel(event.id);
      return;
    }
    const at = DateTime.fromISO(event.start)
      .minus({ minutes: event.reminderMinutesBefore })
      .toUTC();
    if (at <= DateTime.utc()) {
      // El momento del recordatorio ya pasó; no hay nada que programar.
      await this.reminders.cancel(event.id);
      return;
    }
    await this.reminders.schedule(event.id, event.userId, at.toISO()!);
  }
}
