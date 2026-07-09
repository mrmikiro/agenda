/**
 * Borrador de evento producido por el NLU. Las fechas vienen como ISO 8601
 * con offset de la zona del usuario. El NLU NUNCA inventa fecha/hora/lugar:
 * si faltan, quedan ausentes y se reporta en `missingFields`.
 */
export interface EventDraft {
  title?: string;
  start?: string;
  end?: string;
  durationMinutes?: number;
  location?: string;
  notes?: string;
  reminderMinutesBefore?: number;
}

/** Cómo identifica el usuario un evento existente ("la junta con Carlos"). */
export interface EventReference {
  titleQuery?: string;
  /** YYYY-MM-DD en la zona del usuario, si el usuario acotó el día. */
  date?: string;
}

export interface DateRange {
  /** ISO 8601 con offset. */
  from: string;
  to: string;
}

export type Intent =
  | { type: 'create_event'; draft: EventDraft }
  | { type: 'query_agenda'; range: DateRange; label: string }
  | { type: 'update_event'; ref: EventReference; changes: EventDraft }
  | { type: 'cancel_event'; ref: EventReference }
  | { type: 'add_reminder'; ref: EventReference | null; minutesBefore: number | null }
  | { type: 'small_talk'; reply: string | null }
  | { type: 'unknown' };

export interface NluResult {
  intent: Intent;
  /** Campos indispensables que faltan (p. ej. "start", "title", "minutesBefore"). */
  missingFields: string[];
  /** Pregunta concreta para el usuario cuando falta información. */
  clarifyingQuestion: string | null;
}

export interface NluInput {
  text: string;
  /** Ahora, ISO 8601 con offset en la zona del usuario (referencia para fechas relativas). */
  now: string;
  timezone: string;
  /** Intención pendiente si estamos completando información de un turno anterior. */
  pendingIntent?: Intent;
  /** La pregunta que se le hizo al usuario en el turno anterior. */
  pendingQuestion?: string;
}
