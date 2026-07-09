/**
 * Puerto de transcripción de voz.
 * Implementaciones: Google Speech-to-Text (producción), mock (dev/tests).
 */
export interface TranscriptionProvider {
  transcribe(audio: Buffer, mimeType: string, languageCode?: string): Promise<string>;
}
