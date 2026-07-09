import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router, type Request } from 'express';
import type { Container } from '../container.js';
import type { IncomingMessage } from '../core/ports/messaging-provider.js';

interface WhatsAppWebhookMessage {
  from: string;
  id: string;
  timestamp?: string;
  type: string;
  text?: { body: string };
  audio?: { id: string; mime_type?: string };
  voice?: { id: string; mime_type?: string };
}

function verifySignature(req: Request, appSecret: string): boolean {
  const signature = req.header('x-hub-signature-256');
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!signature || !rawBody) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  try {
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

function normalizeMessage(msg: WhatsAppWebhookMessage, profileName?: string): IncomingMessage {
  const base = {
    from: msg.from,
    messageId: msg.id,
    profileName,
    timestamp: msg.timestamp,
  };
  if (msg.type === 'text' && msg.text) {
    return { ...base, type: 'text', text: msg.text.body };
  }
  const media = msg.audio ?? msg.voice;
  if ((msg.type === 'audio' || msg.type === 'voice') && media) {
    return { ...base, type: 'audio', mediaId: media.id };
  }
  return { ...base, type: 'unsupported' };
}

export function webhookRoutes(container: Container): Router {
  const router = Router();
  const { config, messageHandler } = container;

  // Verificación del webhook (la hace Meta al configurarlo).
  router.get('/webhooks/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token === config.whatsapp.verifyToken) {
      res.status(200).send(challenge);
    } else {
      res.sendStatus(403);
    }
  });

  // Mensajes entrantes. Respondemos 200 de inmediato (Meta exige ack rápido)
  // y procesamos en segundo plano.
  router.post('/webhooks/whatsapp', (req, res) => {
    if (config.whatsapp.appSecret && !verifySignature(req, config.whatsapp.appSecret)) {
      res.sendStatus(401);
      return;
    }
    res.sendStatus(200);

    const body = req.body as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            messages?: WhatsAppWebhookMessage[];
            contacts?: Array<{ profile?: { name?: string } }>;
          };
        }>;
      }>;
    };
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        const profileName = value?.contacts?.[0]?.profile?.name;
        for (const msg of value?.messages ?? []) {
          const incoming = normalizeMessage(msg, profileName);
          messageHandler
            .handle(incoming)
            .catch((err) => console.error('Error en handler de webhook', err));
        }
      }
    }
  });

  return router;
}
