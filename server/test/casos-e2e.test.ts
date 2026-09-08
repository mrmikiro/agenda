import { describe, expect, it } from 'vitest';
import { CASOS, correrCaso } from './casos/casos.js';

/**
 * Los 10 casos de uso, de extremo a extremo sobre la app real
 * (webhook -> núcleo -> API web / SSE / recordatorios).
 * La transcripción legible se obtiene con `npm run casos`.
 */
describe('Los 10 casos', () => {
  for (const caso of CASOS) {
    it(`Caso ${caso.id}: ${caso.titulo}`, async () => {
      const pasos = await correrCaso(caso);
      expect(pasos.length).toBeGreaterThan(0);
    });
  }
});
