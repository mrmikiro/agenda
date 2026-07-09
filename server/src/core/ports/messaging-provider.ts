/**
 * Puerto de mensajería. La lógica de negocio nunca habla con Meta/Twilio
 * directamente: cualquier proveedor que implemente esta interfaz sirve.
 */
export interface MessagingProvider {
  sendText(to: string, message: string): Promise<void>;
  sendTemplate?(to: string, templateName: string, params: string[]): Promise<void>;
  downloadMedia?(mediaId: string): Promise<MediaFile>;
}

export interface MediaFile {
  data: Buffer;
  mimeType: string;
}

/** Mensaje entrante ya normalizado (independiente del proveedor). */
export interface IncomingMessage {
  /** Identificador del usuario (número E.164 en WhatsApp). */
  from: string;
  messageId: string;
  type: 'text' | 'audio' | 'unsupported';
  text?: string;
  mediaId?: string;
  profileName?: string;
  timestamp?: string;
}
