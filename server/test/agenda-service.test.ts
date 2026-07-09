import { describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import { AgendaService } from '../src/core/services/agenda-service.js';
import { MemoryEventRepository } from '../src/adapters/persistence/memory-event-repository.js';
import type { ReminderScheduler } from '../src/core/ports/reminder-scheduler.js';

class FakeScheduler implements ReminderScheduler {
  scheduled: Array<{ eventId: string; atUtc: string }> = [];
  cancelled: string[] = [];
  async schedule(eventId: string, _userId: string, atUtc: string): Promise<void> {
    this.scheduled.push({ eventId, atUtc });
  }
  async cancel(eventId: string): Promise<void> {
    this.cancelled.push(eventId);
  }
}

const TZ = 'America/Mexico_City';

function setup() {
  const repo = new MemoryEventRepository();
  const scheduler = new FakeScheduler();
  const changes: string[] = [];
  const agenda = new AgendaService(repo, scheduler, (userId) => changes.push(userId));
  return { repo, scheduler, agenda, changes };
}

function nextWeekAt(hour: number): string {
  return DateTime.now().setZone(TZ).plus({ days: 7 }).set({ hour, minute: 0, second: 0, millisecond: 0 }).toISO()!;
}

describe('AgendaService', () => {
  it('crea eventos normalizando a UTC y notifica el cambio', async () => {
    const { agenda, changes } = setup();
    const start = nextWeekAt(10);
    const event = await agenda.create({
      userId: 'u1',
      title: 'Presentación de IA',
      start,
      timezone: TZ,
      location: 'Polanco',
      source: 'whatsapp',
    });
    expect(event.start.endsWith('Z')).toBe(true);
    expect(DateTime.fromISO(event.start).toMillis()).toBe(DateTime.fromISO(start).toMillis());
    expect(changes).toEqual(['u1']);

    const day = DateTime.fromISO(start, { zone: TZ });
    const list = await agenda.listBetween('u1', day.startOf('day').toISO()!, day.endOf('day').toISO()!);
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('Presentación de IA');
  });

  it('calcula end a partir de durationMinutes (bloquear tiempo)', async () => {
    const { agenda } = setup();
    const start = nextWeekAt(9);
    const event = await agenda.create({
      userId: 'u1',
      title: 'Preparar slides',
      start,
      durationMinutes: 120,
      timezone: TZ,
      source: 'whatsapp',
    });
    const diff = DateTime.fromISO(event.end!).diff(DateTime.fromISO(event.start), 'minutes').minutes;
    expect(diff).toBe(120);
  });

  it('programa y reprograma recordatorios al crear/mover un evento', async () => {
    const { agenda, scheduler } = setup();
    const start = nextWeekAt(10);
    const event = await agenda.create({
      userId: 'u1',
      title: 'Junta',
      start,
      timezone: TZ,
      reminderMinutesBefore: 30,
      source: 'whatsapp',
    });
    expect(scheduler.scheduled).toHaveLength(1);
    const at = DateTime.fromISO(scheduler.scheduled[0].atUtc);
    expect(DateTime.fromISO(event.start).diff(at, 'minutes').minutes).toBe(30);

    await agenda.update(event.id, { start: nextWeekAt(12) });
    expect(scheduler.scheduled).toHaveLength(2);
  });

  it('cancela eventos y su recordatorio', async () => {
    const { agenda, scheduler } = setup();
    const event = await agenda.create({
      userId: 'u1',
      title: 'Comida',
      start: nextWeekAt(14),
      timezone: TZ,
      reminderMinutesBefore: 15,
      source: 'whatsapp',
    });
    const cancelled = await agenda.cancel(event.id);
    expect(cancelled.status).toBe('cancelled');
    expect(scheduler.cancelled).toContain(event.id);
    expect(await agenda.listUpcoming('u1')).toHaveLength(0);
  });

  it('resuelve referencias en lenguaje natural (findMatching)', async () => {
    const { agenda } = setup();
    await agenda.create({ userId: 'u1', title: 'Junta con Carlos', start: nextWeekAt(10), timezone: TZ, source: 'whatsapp' });
    await agenda.create({ userId: 'u1', title: 'Comida con Ana', start: nextWeekAt(14), timezone: TZ, source: 'whatsapp' });

    const matches = await agenda.findMatching('u1', { titleQuery: 'la junta con carlos' }, TZ);
    expect(matches).toHaveLength(1);
    expect(matches[0].title).toBe('Junta con Carlos');

    const none = await agenda.findMatching('u1', { titleQuery: 'dentista' }, TZ);
    expect(none).toHaveLength(0);
  });
});
