import type { MediaFile, MessagingProvider } from '../../core/ports/messaging-provider.js';

const GRAPH_BASE = 'https://graph.facebook.com/v20.0';

/**
 * Adaptador para WhatsApp Business Platform (Cloud API de Meta).
 * Para cambiar de proveedor (Twilio, MessageBird…) basta con otra
 * implementación de MessagingProvider; la lógica de negocio no cambia.
 */
export class WhatsAppCloudProvider implements MessagingProvider {
  constructor(
    private readonly token: string,
    private readonly phoneNumberId: string,
  ) {}

  async sendText(to: string, message: string): Promise<void> {
    const res = await fetch(`${GRAPH_BASE}/${this.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: message },
      }),
    });
    if (!res.ok) {
      throw new Error(`WhatsApp sendText falló (${res.status}): ${await res.text()}`);
    }
  }

  async sendTemplate(to: string, templateName: string, params: string[]): Promise<void> {
    const res = await fetch(`${GRAPH_BASE}/${this.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'es_MX' },
          components: [
            {
              type: 'body',
              parameters: params.map((text) => ({ type: 'text', text })),
            },
          ],
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`WhatsApp sendTemplate falló (${res.status}): ${await res.text()}`);
    }
  }

  async downloadMedia(mediaId: string): Promise<MediaFile> {
    // 1) Obtener la URL temporal del archivo.
    const metaRes = await fetch(`${GRAPH_BASE}/${mediaId}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!metaRes.ok) {
      throw new Error(`WhatsApp media metadata falló (${metaRes.status}): ${await metaRes.text()}`);
    }
    const meta = (await metaRes.json()) as { url: string; mime_type: string };

    // 2) Descargar el contenido (requiere el mismo Bearer token).
    const fileRes = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!fileRes.ok) {
      throw new Error(`WhatsApp media download falló (${fileRes.status})`);
    }
    return {
      data: Buffer.from(await fileRes.arrayBuffer()),
      mimeType: meta.mime_type,
    };
  }
}
