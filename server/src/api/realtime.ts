import { EventEmitter } from 'node:events';

/**
 * Hub de notificaciones en tiempo real. El AgendaService publica cambios y
 * las conexiones SSE de la web se suscriben. Con múltiples instancias de
 * Cloud Run esto se sustituye por listeners de Firestore o Pub/Sub, pero el
 * contrato hacia la web (SSE) no cambia.
 */
export class RealtimeHub {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  notify(userId: string): void {
    this.emitter.emit('change', userId);
  }

  subscribe(listener: (userId: string) => void): () => void {
    this.emitter.on('change', listener);
    return () => this.emitter.off('change', listener);
  }
}
