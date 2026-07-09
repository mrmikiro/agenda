import type { AgendaEvent } from './types';

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Error ${res.status} en ${path}`);
  return res.json() as Promise<T>;
}

export function fetchToday(userId: string): Promise<AgendaEvent[]> {
  return get<{ events: AgendaEvent[] }>(
    `/api/events/today?userId=${encodeURIComponent(userId)}`,
  ).then((r) => r.events);
}

export function fetchUpcoming(userId: string): Promise<AgendaEvent[]> {
  return get<{ events: AgendaEvent[] }>(
    `/api/events/upcoming?userId=${encodeURIComponent(userId)}`,
  ).then((r) => r.events);
}

/** Suscripción SSE: llama a onChange cada vez que la agenda del usuario cambia. */
export function subscribeToChanges(userId: string, onChange: () => void): () => void {
  const source = new EventSource(`/api/stream?userId=${encodeURIComponent(userId)}`);
  source.addEventListener('agenda_changed', onChange);
  return () => source.close();
}
