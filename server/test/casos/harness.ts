import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { buildApp } from '../../src/app.js';
import type { AppConfig } from '../../src/config.js';
import { buildContainer, type Container } from '../../src/container.js';
import type { NluInput, NluResult } from '../../src/core/domain/intent.js';
import type { MediaFile, MessagingProvider } from '../../src/core/ports/messaging-provider.js';
import type { NluProvider } from '../../src/core/ports/nlu-provider.js';
import type { TranscriptionProvider } from '../../src/core/ports/transcription-provider.js';

export const TZ = 'America/Mexico_City';
export const USUARIO = '5215512345678';
const APP_SECRET = 'test-app-secret';
const INTERNAL_TOKEN = 'test-internal-token';

/**
 * NLU guionizado: sustituye a Claude en los casos de extremo a extremo.
 * Cada turno consume una respuesta de la cola (construida en el momento para
 * que las fechas sean relativas al "ahora" real) y registra la entrada que
 * recibió, de modo que los casos pueden verificar el contexto enviado al NLU.
 */
export class NluGuionizado implements NluProvider {
  readonly entradas: NluInput[] = [];
  private readonly cola: Array<(input: NluInput) => NluResult> = [];

  encolar(resultado: NluResult | ((input: NluInput) => NluResult)): void {
    this.cola.push(typeof resultado === 'function' ? resultado : () => resultado);
  }

  async interpret(input: NluInput): Promise<NluResult> {
    this.entradas.push(input);
    const siguiente = this.cola.shift();
    if (!siguiente) throw new Error(`NLU guionizado sin respuesta encolada para: "${input.text}"`);
    return siguiente(input);
  }
}

/** WhatsApp falso: captura lo que el asistente responde y sirve el audio. */
export class WhatsAppFalso implements MessagingProvider {
  readonly enviados: Array<{ to: string; message: string }> = [];
  readonly mediaDescargados: string[] = [];
  private consumidos = 0;
  private esperando: Array<() => void> = [];

  async sendText(to: string, message: string): Promise<void> {
    this.enviados.push({ to, message });
    for (const resolver of this.esperando.splice(0)) resolver();
  }

  async downloadMedia(mediaId: string): Promise<MediaFile> {
    this.mediaDescargados.push(mediaId);
    return { data: Buffer.from('audio-ogg-falso'), mimeType: 'audio/ogg; codecs=opus' };
  }

  /** Espera la siguiente respuesta saliente (el webhook procesa en segundo plano). */
  async siguiente(timeoutMs = 5_000): Promise<string> {
    if (this.consumidos >= this.enviados.length) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timeout esperando la respuesta del asistente')), timeoutMs);
        this.esperando.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return this.enviados[this.consumidos++].message;
  }

  /** true si no llegó ninguna respuesta nueva durante `ms`. */
  async silencioDurante(ms: number): Promise<boolean> {
    const antes = this.enviados.length;
    await new Promise((r) => setTimeout(r, ms));
    return this.enviados.length === antes;
  }
}

/** Transcripción con texto configurable por caso (sustituye a Google STT). */
export class TranscriptorGuionizado implements TranscriptionProvider {
  texto = '¿Qué tengo hoy?';
  readonly llamadas: Array<{ mimeType: string; languageCode?: string }> = [];

  async transcribe(_audio: Buffer, mimeType: string, languageCode?: string): Promise<string> {
    this.llamadas.push({ mimeType, languageCode });
    return this.texto;
  }
}

function configDePrueba(): AppConfig {
  return {
    port: 0,
    publicUrl: 'http://localhost',
    defaultTimezone: TZ,
    messagingProvider: 'console',
    whatsapp: { token: '', phoneNumberId: '', verifyToken: 'verify-token-de-prueba', appSecret: APP_SECRET },
    nluProvider: 'rules',
    anthropic: { apiKey: '', model: 'claude-opus-4-8', effort: 'low' },
    persistence: 'memory',
    transcriber: 'mock',
    scheduler: 'memory',
    gcp: { project: '', tasksQueue: 'reminders', tasksLocation: 'us-central1' },
    internalToken: INTERNAL_TOKEN,
    webApiKey: '',
  };
}

export interface Harness {
  baseUrl: string;
  container: Container;
  nlu: NluGuionizado;
  whatsapp: WhatsAppFalso;
  transcriptor: TranscriptorGuionizado;
  /** Envía un mensaje de texto por el webhook de Meta (con firma HMAC) y devuelve la respuesta. */
  texto(mensaje: string): Promise<string>;
  /** Envía una nota de voz por el webhook y devuelve la respuesta. */
  nota(mediaId?: string): Promise<string>;
  /** Envía un tipo no soportado (p. ej. imagen) y devuelve la respuesta. */
  imagen(): Promise<string>;
  /** Llama al webhook con un cuerpo arbitrario; devuelve el status HTTP. */
  webhookCrudo(body: unknown, firma?: string): Promise<number>;
  api<T>(ruta: string): Promise<T>;
  dispararRecordatorio(body: unknown, token?: string): Promise<number>;
  /** Abre el SSE de la web (como hace la web al montar) y devuelve una escucha. */
  escucharSse(): Promise<EscuchaSse>;
  cerrar(): Promise<void>;
}

function firmar(cuerpo: string): string {
  return `sha256=${createHmac('sha256', APP_SECRET).update(cuerpo).digest('hex')}`;
}

function sobreWhatsApp(mensaje: Record<string, unknown>): unknown {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-id',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              contacts: [{ profile: { name: 'Miguel' }, wa_id: USUARIO }],
              messages: [mensaje],
            },
          },
        ],
      },
    ],
  };
}

/** Suscripción SSE viva: acumula los eventos que el servidor empuja. */
export interface EscuchaSse {
  eventos: string[];
  esperarEvento(nombre: string, timeoutMs?: number): Promise<boolean>;
  cerrar(): void;
}

async function abrirSse(url: string): Promise<EscuchaSse> {
  const control = new AbortController();
  const res = await fetch(url, { signal: control.signal });
  const lector = res.body!.getReader();
  const eventos: string[] = [];
  const decodificador = new TextDecoder();
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        for (const linea of decodificador.decode(value).split('\n')) {
          if (linea.startsWith('event: ')) eventos.push(linea.slice(7).trim());
        }
      }
    } catch {
      // conexión cerrada por el test
    }
  })();
  await esperarA(() => eventos.includes('connected'), 2_000);
  return {
    eventos,
    esperarEvento: (nombre, timeoutMs = 3_000) => esperarA(() => eventos.includes(nombre), timeoutMs),
    cerrar: () => control.abort(),
  };
}

async function esperarA(condicion: () => boolean, timeoutMs: number): Promise<boolean> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (condicion()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return condicion();
}

let contadorMensajes = 0;

export async function iniciarHarness(): Promise<Harness> {
  const nlu = new NluGuionizado();
  const whatsapp = new WhatsAppFalso();
  const transcriptor = new TranscriptorGuionizado();
  const container = buildContainer(configDePrueba(), { nlu, messaging: whatsapp, transcriber: transcriptor });
  const app = buildApp(container);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function webhookCrudo(body: unknown, firma?: string): Promise<number> {
    const cuerpo = JSON.stringify(body);
    const res = await fetch(`${baseUrl}/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': firma ?? firmar(cuerpo) },
      body: cuerpo,
    });
    return res.status;
  }

  async function enviar(mensaje: Record<string, unknown>): Promise<string> {
    const status = await webhookCrudo(sobreWhatsApp({ id: `wamid.${++contadorMensajes}`, from: USUARIO, ...mensaje }));
    if (status !== 200) throw new Error(`El webhook respondió ${status}`);
    return whatsapp.siguiente();
  }

  return {
    baseUrl,
    container,
    nlu,
    whatsapp,
    transcriptor,
    texto: (mensaje) => enviar({ type: 'text', text: { body: mensaje } }),
    nota: (mediaId = 'media-1') => enviar({ type: 'audio', audio: { id: mediaId, mime_type: 'audio/ogg; codecs=opus' } }),
    imagen: () => enviar({ type: 'image', image: { id: 'img-1' } }),
    webhookCrudo,
    async api<T>(ruta: string): Promise<T> {
      const res = await fetch(`${baseUrl}${ruta}`);
      if (!res.ok) throw new Error(`GET ${ruta} -> ${res.status}`);
      return (await res.json()) as T;
    },
    async dispararRecordatorio(body: unknown, token = INTERNAL_TOKEN): Promise<number> {
      const res = await fetch(`${baseUrl}/internal/reminders/dispatch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-token': token },
        body: JSON.stringify(body),
      });
      return res.status;
    },
    async escucharSse(): Promise<EscuchaSse> {
      return abrirSse(`${baseUrl}/api/stream?userId=${USUARIO}`);
    },
    async cerrar(): Promise<void> {
      // Los recordatorios en memoria son timers: cancelarlos evita dejar el
      // proceso vivo al terminar el caso.
      for (const evento of await container.agenda.listUpcoming(USUARIO, 100)) {
        await container.scheduler.cancel(evento.id);
      }
      await new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}
