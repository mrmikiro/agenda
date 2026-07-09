import speech from '@google-cloud/speech';
import type { TranscriptionProvider } from '../../core/ports/transcription-provider.js';

function encodingFor(mimeType: string): 'OGG_OPUS' | 'MP3' | 'ENCODING_UNSPECIFIED' {
  if (mimeType.includes('ogg') || mimeType.includes('opus')) return 'OGG_OPUS';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'MP3';
  return 'ENCODING_UNSPECIFIED';
}

/**
 * Transcripción con Google Speech-to-Text. Las notas de voz de WhatsApp
 * llegan como audio/ogg (codec Opus) a 16 kHz.
 */
export class GoogleSpeechTranscriber implements TranscriptionProvider {
  private readonly client = new speech.SpeechClient();

  async transcribe(audio: Buffer, mimeType: string, languageCode = 'es-MX'): Promise<string> {
    const [response] = await this.client.recognize({
      config: {
        encoding: encodingFor(mimeType),
        sampleRateHertz: 16000,
        languageCode,
        enableAutomaticPunctuation: true,
      },
      audio: { content: audio.toString('base64') },
    });
    return (response.results ?? [])
      .map((r) => r.alternatives?.[0]?.transcript ?? '')
      .join(' ')
      .trim();
  }
}
