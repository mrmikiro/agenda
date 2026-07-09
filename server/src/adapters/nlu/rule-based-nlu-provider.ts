import { DateTime } from 'luxon';
import type { NluInput, NluResult } from '../../core/domain/intent.js';
import type { NluProvider } from '../../core/ports/nlu-provider.js';

/**
 * NLU mínimo basado en reglas para desarrollo local sin ANTHROPIC_API_KEY.
 * Cubre consultas ("¿qué tengo hoy/mañana/esta semana?") y saludos.
 * Todo lo demás devuelve `unknown` (el asistente responde con la ayuda).
 */
export class RuleBasedNluProvider implements NluProvider {
  async interpret(input: NluInput): Promise<NluResult> {
    const text = input.text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '');
    const now = DateTime.fromISO(input.now, { zone: input.timezone });

    if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|que tal)/.test(text)) {
      return {
        intent: { type: 'small_talk', reply: '¡Hola! 👋 Soy tu asistente de agenda. ¿Qué necesitas?' },
        missingFields: [],
        clarifyingQuestion: null,
      };
    }

    const isQuery = /(que tengo|que hay|mi agenda|mis eventos|agenda)/.test(text);
    if (isQuery) {
      if (/manana/.test(text)) {
        const from = now.plus({ days: 1 }).startOf('day');
        return this.query(from, from.endOf('day'), 'Mañana');
      }
      if (/semana/.test(text)) {
        return this.query(now.startOf('day'), now.plus({ days: 7 }).endOf('day'), 'Esta semana');
      }
      return this.query(now.startOf('day'), now.endOf('day'), 'Hoy');
    }

    return { intent: { type: 'unknown' }, missingFields: [], clarifyingQuestion: null };
  }

  private query(from: DateTime, to: DateTime, label: string): NluResult {
    return {
      intent: { type: 'query_agenda', range: { from: from.toISO()!, to: to.toISO()! }, label },
      missingFields: [],
      clarifyingQuestion: null,
    };
  }
}
