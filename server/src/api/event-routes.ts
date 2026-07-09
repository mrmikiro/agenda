import { Router, type NextFunction, type Request, type Response } from 'express';
import { DateTime } from 'luxon';
import type { Container } from '../container.js';

/**
 * API que consume la web. Autenticación mínima para el MVP: header
 * X-Api-Key opcional (WEB_API_KEY). En producción esto se sustituye por
 * Firebase Auth / Identity Platform con el userId derivado del token.
 */
export function eventRoutes(container: Container): Router {
  const router = Router();
  const { agenda, config, realtime } = container;

  function auth(req: Request, res: Response, next: NextFunction): void {
    if (config.webApiKey && req.header('x-api-key') !== config.webApiKey) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    next();
  }

  function requireUser(req: Request, res: Response): string | null {
    const userId = req.query.userId;
    if (typeof userId !== 'string' || !userId) {
      res.status(400).json({ error: 'userId es requerido' });
      return null;
    }
    return userId;
  }

  router.get('/api/events/today', auth, async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const tz = (req.query.tz as string) || config.defaultTimezone;
    const now = DateTime.now().setZone(tz);
    const events = await agenda.listBetween(userId, now.startOf('day').toISO()!, now.endOf('day').toISO()!);
    res.json({ events });
  });

  router.get('/api/events/upcoming', auth, async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const limit = Number(req.query.limit ?? 25);
    const events = await agenda.listUpcoming(userId, limit);
    res.json({ events });
  });

  router.get('/api/events/:id', auth, async (req, res) => {
    const event = await agenda.getById(req.params.id);
    if (!event) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json({ event });
  });

  // SSE: la web se suscribe y recibe un aviso cada vez que cambia la agenda
  // del usuario; con eso refresca los datos vía la API normal.
  router.get('/api/stream', auth, (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write('event: connected\ndata: {}\n\n');

    const unsubscribe = realtime.subscribe((changedUserId) => {
      if (changedUserId === userId) {
        res.write(`event: agenda_changed\ndata: ${JSON.stringify({ userId })}\n\n`);
      }
    });
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  return router;
}
