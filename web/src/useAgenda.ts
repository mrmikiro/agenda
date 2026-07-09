import { useCallback, useEffect, useState } from 'react';
import { fetchToday, fetchUpcoming, subscribeToChanges } from './api';
import type { AgendaEvent } from './types';

const POLL_INTERVAL_MS = 30_000;

/**
 * Carga "hoy" y "próximos" y los mantiene frescos:
 * - suscripción SSE (tiempo casi real cuando el asistente cambia algo)
 * - polling de respaldo cada 30 s
 */
export function useAgenda(userId: string) {
  const [today, setToday] = useState<AgendaEvent[]>([]);
  const [upcoming, setUpcoming] = useState<AgendaEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const [t, u] = await Promise.all([fetchToday(userId), fetchUpcoming(userId)]);
      setToday(t);
      setUpcoming(u);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando la agenda');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    setLoading(true);
    void refresh();
    const unsubscribe = subscribeToChanges(userId, () => void refresh());
    const interval = setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [userId, refresh]);

  return { today, upcoming, loading, error, refresh };
}
