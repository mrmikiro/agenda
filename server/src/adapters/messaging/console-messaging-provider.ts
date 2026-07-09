import type { MediaFile, MessagingProvider } from '../../core/ports/messaging-provider.js';

/** Proveedor de mensajería para desarrollo local: imprime en consola. */
export class ConsoleMessagingProvider implements MessagingProvider {
  async sendText(to: string, message: string): Promise<void> {
    console.log(`\n📤 [WhatsApp -> ${to}]\n${message}\n`);
  }

  async downloadMedia(_mediaId: string): Promise<MediaFile> {
    return { data: Buffer.alloc(0), mimeType: 'audio/ogg' };
  }
}
