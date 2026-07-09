import { Router } from 'express';
import type { Container } from '../container.js';

/** Endpoints internos (Cloud Tasks -> servidor). Protegidos por token compartido. */
export function internalRoutes(container: Container): Router {
  const router = Router();
  const { config, dispatchReminder } = container;

  router.post('/internal/reminders/dispatch', async (req, res) => {
    if (req.header('x-internal-token') !== config.internalToken) {
      res.sendStatus(401);
      return;
    }
    const { eventId, userId, at } = req.body as { eventId?: string; userId?: string; at?: string };
    if (!eventId || !userId || !at) {
      res.status(400).json({ error: 'eventId, userId y at son requeridos' });
      return;
    }
    try {
      await dispatchReminder(eventId, userId, at);
      res.sendStatus(204);
    } catch (err) {
      console.error('Error despachando recordatorio', err);
      // 500 hace que Cloud Tasks reintente con backoff.
      res.sendStatus(500);
    }
  });

  return router;
}
