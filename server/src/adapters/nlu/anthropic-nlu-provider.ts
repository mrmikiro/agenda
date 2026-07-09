import Anthropic from '@anthropic-ai/sdk';
import type { Intent, NluInput, NluResult } from '../../core/domain/intent.js';
import type { NluProvider } from '../../core/ports/nlu-provider.js';

const SYSTEM_PROMPT = `Eres el módulo de interpretación (NLU) de un asistente de agenda que atiende por WhatsApp en español.
Tu única tarea es convertir el mensaje del usuario en una intención estructurada.

Reglas estrictas:
1. NUNCA inventes datos que el usuario no dijo: título, fecha, hora, lugar o duración. Si falta un dato indispensable, déjalo en null, inclúyelo en missingFields y formula UNA pregunta concreta en español en clarifyingQuestion.
2. Resuelve expresiones relativas ("mañana", "el jueves", "en dos horas") usando la fecha/hora de referencia del contexto. "El jueves" significa el próximo jueves en el futuro.
3. Todas las fechas y horas de salida van en ISO 8601 con el offset de la zona horaria del usuario (ej. 2026-07-10T10:00:00-06:00).
4. Si el contexto trae una intención pendiente, el mensaje del usuario responde a la pregunta previa: fusiona la información nueva con la pendiente y devuelve la intención COMPLETA resultante.
5. "Bloquéame dos horas el lunes para X" es create_event con title X y durationMinutes 120.
6. Para consultas ("¿qué tengo hoy?", "esta semana"), devuelve query_agenda con range cubriendo el periodo completo en la zona del usuario y un label corto ("Hoy", "Mañana", "Esta semana").
7. Para mover/cambiar un evento usa update_event: ref describe cómo lo identificó el usuario (titleQuery con las palabras clave, date si acotó el día) y changes solo lo que cambia.
8. Para cancelar usa cancel_event con ref. Para recordatorios usa add_reminder (minutesBefore en minutos; ref null si el usuario no especificó evento, p. ej. justo después de crear uno).
9. Saludos o cortesía: small_talk con una respuesta breve y cálida en reply.
10. Si el mensaje no tiene relación con la agenda o no se entiende: unknown.`;

const NULLABLE_STRING = { type: ['string', 'null'] };
const NULLABLE_INT = { type: ['integer', 'null'] };

const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'start', 'end', 'durationMinutes', 'location', 'notes', 'reminderMinutesBefore'],
  properties: {
    title: NULLABLE_STRING,
    start: { ...NULLABLE_STRING, description: 'ISO 8601 con offset de la zona del usuario' },
    end: NULLABLE_STRING,
    durationMinutes: NULLABLE_INT,
    location: NULLABLE_STRING,
    notes: NULLABLE_STRING,
    reminderMinutesBefore: NULLABLE_INT,
  },
} as const;

const REF_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['titleQuery', 'date'],
  properties: {
    titleQuery: { ...NULLABLE_STRING, description: 'Palabras clave con las que el usuario identificó el evento' },
    date: { ...NULLABLE_STRING, description: 'YYYY-MM-DD si el usuario acotó el día' },
  },
} as const;

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'intentType', 'draft', 'changes', 'ref', 'rangeFrom', 'rangeTo', 'label',
    'minutesBefore', 'reply', 'missingFields', 'clarifyingQuestion',
  ],
  properties: {
    intentType: {
      type: 'string',
      enum: ['create_event', 'query_agenda', 'update_event', 'cancel_event', 'add_reminder', 'small_talk', 'unknown'],
    },
    draft: { anyOf: [DRAFT_SCHEMA, { type: 'null' }], description: 'Solo para create_event' },
    changes: { anyOf: [DRAFT_SCHEMA, { type: 'null' }], description: 'Solo para update_event: únicamente los campos que cambian' },
    ref: { anyOf: [REF_SCHEMA, { type: 'null' }], description: 'Para update_event, cancel_event y add_reminder' },
    rangeFrom: { ...NULLABLE_STRING, description: 'Solo query_agenda: inicio del periodo, ISO 8601 con offset' },
    rangeTo: { ...NULLABLE_STRING, description: 'Solo query_agenda: fin del periodo, ISO 8601 con offset' },
    label: { ...NULLABLE_STRING, description: 'Solo query_agenda: etiqueta corta del periodo' },
    minutesBefore: { ...NULLABLE_INT, description: 'Solo add_reminder' },
    reply: { ...NULLABLE_STRING, description: 'Solo small_talk' },
    missingFields: { type: 'array', items: { type: 'string' } },
    clarifyingQuestion: NULLABLE_STRING,
  },
} as const;

interface RawNluOutput {
  intentType: string;
  draft: Record<string, unknown> | null;
  changes: Record<string, unknown> | null;
  ref: { titleQuery: string | null; date: string | null } | null;
  rangeFrom: string | null;
  rangeTo: string | null;
  label: string | null;
  minutesBefore: number | null;
  reply: string | null;
  missingFields: string[];
  clarifyingQuestion: string | null;
}

function compactDraft(raw: Record<string, unknown> | null): Record<string, unknown> {
  if (!raw) return {};
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null && v !== undefined));
}

export class AnthropicNluProvider implements NluProvider {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string = 'claude-opus-4-8',
    private readonly effort: 'low' | 'medium' | 'high' = 'low',
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async interpret(input: NluInput): Promise<NluResult> {
    const context = [
      `- Ahora: ${input.now}`,
      `- Zona horaria del usuario: ${input.timezone}`,
      `- Intención pendiente: ${input.pendingIntent ? JSON.stringify(input.pendingIntent) : 'ninguna'}`,
      `- Pregunta previa al usuario: ${input.pendingQuestion ?? 'ninguna'}`,
    ].join('\n');

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: this.effort,
        format: { type: 'json_schema', schema: OUTPUT_SCHEMA },
      },
      messages: [
        {
          role: 'user',
          content: `Contexto:\n${context}\n\nMensaje del usuario:\n"""${input.text}"""`,
        },
      ],
    });

    if (response.stop_reason === 'refusal') {
      return { intent: { type: 'unknown' }, missingFields: [], clarifyingQuestion: null };
    }
    const textBlock = response.content.find((b) => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') {
      return { intent: { type: 'unknown' }, missingFields: [], clarifyingQuestion: null };
    }
    try {
      const raw = JSON.parse(textBlock.text) as RawNluOutput;
      return this.toResult(raw);
    } catch (err) {
      console.error('NLU: salida no parseable', err);
      return { intent: { type: 'unknown' }, missingFields: [], clarifyingQuestion: null };
    }
  }

  private toResult(raw: RawNluOutput): NluResult {
    const base = {
      missingFields: raw.missingFields ?? [],
      clarifyingQuestion: raw.clarifyingQuestion ?? null,
    };
    const ref = raw.ref
      ? {
          ...(raw.ref.titleQuery ? { titleQuery: raw.ref.titleQuery } : {}),
          ...(raw.ref.date ? { date: raw.ref.date } : {}),
        }
      : null;
    let intent: Intent;
    switch (raw.intentType) {
      case 'create_event':
        intent = { type: 'create_event', draft: compactDraft(raw.draft) };
        break;
      case 'query_agenda':
        if (!raw.rangeFrom || !raw.rangeTo) {
          intent = { type: 'unknown' };
          break;
        }
        intent = {
          type: 'query_agenda',
          range: { from: raw.rangeFrom, to: raw.rangeTo },
          label: raw.label ?? 'Tu agenda',
        };
        break;
      case 'update_event':
        intent = { type: 'update_event', ref: ref ?? {}, changes: compactDraft(raw.changes) };
        break;
      case 'cancel_event':
        intent = { type: 'cancel_event', ref: ref ?? {} };
        break;
      case 'add_reminder':
        intent = { type: 'add_reminder', ref, minutesBefore: raw.minutesBefore ?? null };
        break;
      case 'small_talk':
        intent = { type: 'small_talk', reply: raw.reply ?? null };
        break;
      default:
        intent = { type: 'unknown' };
    }
    return { intent, ...base };
  }
}
