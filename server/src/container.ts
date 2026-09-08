import { Firestore } from '@google-cloud/firestore';
import type { AppConfig } from './config.js';
import { AgendaService } from './core/services/agenda-service.js';
import { MessageHandler } from './core/services/message-handler.js';
import { createReminderDispatcher, type ReminderDispatcher } from './core/services/reminder-dispatcher.js';
import type { ConversationStore } from './core/ports/conversation-store.js';
import type { EventRepository } from './core/ports/event-repository.js';
import type { MessagingProvider } from './core/ports/messaging-provider.js';
import type { NluProvider } from './core/ports/nlu-provider.js';
import type { ReminderScheduler } from './core/ports/reminder-scheduler.js';
import type { TranscriptionProvider } from './core/ports/transcription-provider.js';
import { AnthropicNluProvider } from './adapters/nlu/anthropic-nlu-provider.js';
import { RuleBasedNluProvider } from './adapters/nlu/rule-based-nlu-provider.js';
import { ConsoleMessagingProvider } from './adapters/messaging/console-messaging-provider.js';
import { WhatsAppCloudProvider } from './adapters/messaging/whatsapp-cloud-provider.js';
import { MemoryEventRepository } from './adapters/persistence/memory-event-repository.js';
import { MemoryConversationStore } from './adapters/persistence/memory-conversation-store.js';
import { FirestoreEventRepository } from './adapters/persistence/firestore-event-repository.js';
import { FirestoreConversationStore } from './adapters/persistence/firestore-conversation-store.js';
import { MockTranscriber } from './adapters/transcription/mock-transcriber.js';
import { GoogleSpeechTranscriber } from './adapters/transcription/google-speech-transcriber.js';
import { InProcessScheduler } from './adapters/reminders/in-process-scheduler.js';
import { CloudTasksScheduler } from './adapters/reminders/cloud-tasks-scheduler.js';
import { RealtimeHub } from './api/realtime.js';

export interface Container {
  config: AppConfig;
  events: EventRepository;
  conversations: ConversationStore;
  messaging: MessagingProvider;
  nlu: NluProvider;
  transcriber: TranscriptionProvider;
  scheduler: ReminderScheduler;
  agenda: AgendaService;
  messageHandler: MessageHandler;
  realtime: RealtimeHub;
  dispatchReminder: ReminderDispatcher;
}

/**
 * Overrides de adaptadores para pruebas de extremo a extremo: permiten
 * ejercitar la app real (rutas HTTP + núcleo) con dobles en los bordes
 * (NLU guionizado, WhatsApp falso, transcripción fija) sin credenciales.
 */
export type ContainerOverrides = Partial<Pick<Container, 'messaging' | 'nlu' | 'transcriber'>>;

/** Composition root: elige adaptadores según la configuración. */
export function buildContainer(config: AppConfig, overrides: ContainerOverrides = {}): Container {
  let events: EventRepository;
  let conversations: ConversationStore;
  if (config.persistence === 'firestore') {
    const firestore = new Firestore({ projectId: config.gcp.project || undefined });
    events = new FirestoreEventRepository(firestore);
    conversations = new FirestoreConversationStore(firestore);
  } else {
    events = new MemoryEventRepository();
    conversations = new MemoryConversationStore();
  }

  const messaging: MessagingProvider =
    overrides.messaging ??
    (config.messagingProvider === 'whatsapp'
      ? new WhatsAppCloudProvider(config.whatsapp.token, config.whatsapp.phoneNumberId)
      : new ConsoleMessagingProvider());

  const nlu: NluProvider =
    overrides.nlu ??
    (config.nluProvider === 'anthropic'
      ? new AnthropicNluProvider(config.anthropic.apiKey, config.anthropic.model, config.anthropic.effort)
      : new RuleBasedNluProvider());

  const transcriber: TranscriptionProvider =
    overrides.transcriber ??
    (config.transcriber === 'google' ? new GoogleSpeechTranscriber() : new MockTranscriber());

  const dispatchReminder = createReminderDispatcher(events, messaging);

  const scheduler: ReminderScheduler =
    config.scheduler === 'cloudtasks'
      ? new CloudTasksScheduler(
          config.gcp.project,
          config.gcp.tasksLocation,
          config.gcp.tasksQueue,
          `${config.publicUrl}/internal/reminders/dispatch`,
          config.internalToken,
        )
      : new InProcessScheduler(dispatchReminder);

  const realtime = new RealtimeHub();
  const agenda = new AgendaService(events, scheduler, (userId) => realtime.notify(userId));

  const messageHandler = new MessageHandler({
    agenda,
    nlu,
    messaging,
    transcriber,
    conversations,
    defaultTimezone: config.defaultTimezone,
  });

  return {
    config,
    events,
    conversations,
    messaging,
    nlu,
    transcriber,
    scheduler,
    agenda,
    messageHandler,
    realtime,
    dispatchReminder,
  };
}
