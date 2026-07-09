import type { TranscriptionProvider } from '../../core/ports/transcription-provider.js';

/**
 * Mock de transcripción para desarrollo/tests. Mantiene el contrato del
 * puerto para que el flujo de audio quede listo sin depender de GCP.
 */
export class MockTranscriber implements TranscriptionProvider {
  constructor(private readonly fixedText = '¿Qué tengo hoy?') {}

  async transcribe(_audio: Buffer, _mimeType: string): Promise<string> {
    console.warn('MockTranscriber: devolviendo transcripción fija (configura TRANSCRIBER=google en producción)');
    return this.fixedText;
  }
}
