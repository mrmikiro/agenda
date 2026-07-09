export interface AppConfig {
  port: number;
  publicUrl: string;
  defaultTimezone: string;
  messagingProvider: 'console' | 'whatsapp';
  whatsapp: {
    token: string;
    phoneNumberId: string;
    verifyToken: string;
    appSecret: string;
  };
  nluProvider: 'rules' | 'anthropic';
  anthropic: {
    apiKey: string;
    model: string;
    effort: 'low' | 'medium' | 'high';
  };
  persistence: 'memory' | 'firestore';
  transcriber: 'mock' | 'google';
  scheduler: 'memory' | 'cloudtasks';
  gcp: {
    project: string;
    tasksQueue: string;
    tasksLocation: string;
  };
  internalToken: string;
  webApiKey: string;
}

function env(name: string, fallback = ''): string {
  return process.env[name] ?? fallback;
}

function choice<T extends string>(name: string, allowed: T[], fallback: T): T {
  const value = env(name, fallback);
  if (!allowed.includes(value as T)) {
    throw new Error(`${name}=${value} no es válido. Opciones: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function loadConfig(): AppConfig {
  return {
    port: Number(env('PORT', '8080')),
    publicUrl: env('PUBLIC_URL', `http://localhost:${env('PORT', '8080')}`),
    defaultTimezone: env('DEFAULT_TIMEZONE', 'America/Mexico_City'),
    messagingProvider: choice('MESSAGING_PROVIDER', ['console', 'whatsapp'], 'console'),
    whatsapp: {
      token: env('WHATSAPP_TOKEN'),
      phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID'),
      verifyToken: env('WHATSAPP_VERIFY_TOKEN', 'dev-verify-token'),
      appSecret: env('WHATSAPP_APP_SECRET'),
    },
    nluProvider: choice('NLU_PROVIDER', ['rules', 'anthropic'], process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'rules'),
    anthropic: {
      apiKey: env('ANTHROPIC_API_KEY'),
      model: env('ANTHROPIC_MODEL', 'claude-opus-4-8'),
      effort: choice('NLU_EFFORT', ['low', 'medium', 'high'], 'low'),
    },
    persistence: choice('PERSISTENCE', ['memory', 'firestore'], 'memory'),
    transcriber: choice('TRANSCRIBER', ['mock', 'google'], 'mock'),
    scheduler: choice('SCHEDULER', ['memory', 'cloudtasks'], 'memory'),
    gcp: {
      project: env('GOOGLE_CLOUD_PROJECT'),
      tasksQueue: env('CLOUD_TASKS_QUEUE', 'reminders'),
      tasksLocation: env('CLOUD_TASKS_LOCATION', 'us-central1'),
    },
    internalToken: env('INTERNAL_TOKEN', 'dev-internal-token'),
    webApiKey: env('WEB_API_KEY'),
  };
}
