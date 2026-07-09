export type EventStatus = 'confirmed' | 'cancelled';
export type EventSource = 'whatsapp' | 'web';

/**
 * Evento de agenda. `start`/`end` se almacenan siempre en UTC (ISO 8601);
 * `timezone` es la zona del usuario para presentación.
 */
export interface AgendaEvent {
  id: string;
  userId: string;
  title: string;
  start: string;
  end: string | null;
  timezone: string;
  location: string | null;
  notes: string | null;
  status: EventStatus;
  reminderMinutesBefore: number | null;
  source: EventSource;
  createdAt: string;
  updatedAt: string;
}

export interface NewEventInput {
  userId: string;
  title: string;
  /** ISO 8601, puede traer offset (se normaliza a UTC al guardar). */
  start: string;
  end?: string | null;
  durationMinutes?: number | null;
  timezone: string;
  location?: string | null;
  notes?: string | null;
  reminderMinutesBefore?: number | null;
  source: EventSource;
}

export interface EventChanges {
  title?: string;
  start?: string;
  end?: string | null;
  durationMinutes?: number | null;
  location?: string | null;
  notes?: string | null;
  reminderMinutesBefore?: number | null;
}
