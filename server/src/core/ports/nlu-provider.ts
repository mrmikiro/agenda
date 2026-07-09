import type { NluInput, NluResult } from '../domain/intent.js';

/**
 * Puerto de interpretación de lenguaje natural.
 * Implementaciones: Anthropic (producción), reglas básicas (dev sin API key).
 */
export interface NluProvider {
  interpret(input: NluInput): Promise<NluResult>;
}
