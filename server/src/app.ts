import express, { type Request } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Container } from './container.js';
import { eventRoutes } from './api/event-routes.js';
import { internalRoutes } from './api/internal-routes.js';
import { webhookRoutes } from './api/webhook-routes.js';

export function buildApp(container: Container): express.Express {
  const app = express();
  app.disable('x-powered-by');

  // Guardamos el cuerpo crudo para validar la firma del webhook de Meta.
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });

  app.use(webhookRoutes(container));
  app.use(eventRoutes(container));
  app.use(internalRoutes(container));

  // Si existe el build de la web (copiado en la imagen Docker), servirlo.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const publicDir = path.resolve(here, '../public');
  if (existsSync(publicDir)) {
    app.use(express.static(publicDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(publicDir, 'index.html'));
    });
  }

  return app;
}
