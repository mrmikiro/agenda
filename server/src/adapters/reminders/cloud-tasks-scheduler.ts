import { CloudTasksClient } from '@google-cloud/tasks';
import { randomUUID } from 'node:crypto';
import type { ReminderScheduler } from '../../core/ports/reminder-scheduler.js';

/**
 * Scheduler sobre Cloud Tasks. Cada recordatorio es una tarea HTTP que llama
 * de vuelta a POST {targetUrl} en el momento programado.
 *
 * Los nombres de tarea de Cloud Tasks no se pueden reutilizar tras borrarlos,
 * así que usamos nombres únicos y NO borramos tareas al cancelar/reprogramar:
 * el endpoint de dispatch valida contra el estado actual del evento (si el
 * evento se movió o canceló, la tarea vieja se ignora al llegar).
 */
export class CloudTasksScheduler implements ReminderScheduler {
  private readonly client = new CloudTasksClient();

  constructor(
    private readonly project: string,
    private readonly location: string,
    private readonly queue: string,
    private readonly targetUrl: string,
    private readonly internalToken: string,
  ) {}

  async schedule(eventId: string, userId: string, atUtc: string): Promise<void> {
    const parent = this.client.queuePath(this.project, this.location, this.queue);
    const payload = { eventId, userId, at: atUtc };
    await this.client.createTask({
      parent,
      task: {
        name: `${parent}/tasks/reminder-${eventId}-${randomUUID().slice(0, 8)}`,
        scheduleTime: { seconds: Math.floor(Date.parse(atUtc) / 1000) },
        httpRequest: {
          httpMethod: 'POST',
          url: this.targetUrl,
          headers: {
            'Content-Type': 'application/json',
            'X-Internal-Token': this.internalToken,
          },
          body: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      },
    });
  }

  async cancel(_eventId: string): Promise<void> {
    // Intencionalmente vacío: la validación en el dispatch descarta tareas obsoletas.
  }
}
