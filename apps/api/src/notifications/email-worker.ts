import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env';
import { CustomerPayments } from '../billing/customer-payments.service';
import { REDIS } from '../redis/redis.module';
import { EMAIL_QUEUE, NotificationQueue, type EmailJob } from './notification-queue';
import { NotificationsService } from './notifications.service';

const SWEEP_EVERY_MS = 15 * 60_000;

/**
 * Consumes the email queue. Runs inside the API process by default (one process on the free
 * host); set EMAIL_WORKER=false to run the API without it.
 */
@Injectable()
export class EmailWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(EmailWorker.name);
  private worker: Worker<EmailJob> | null = null;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
    private readonly queue: NotificationQueue,
    private readonly notifications: NotificationsService,
    private readonly payments: CustomerPayments,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get('EMAIL_WORKER', { infer: true })) return;
    this.worker = new Worker<EmailJob>(EMAIL_QUEUE, (job) => this.run(job.data), {
      connection: this.redis,
      prefix: this.config.get('QUEUE_PREFIX', { infer: true }),
      concurrency: 5,
    });
    this.worker.on('failed', (job, error) => {
      this.logger.warn(
        { err: error, job: job?.data, attempt: job?.attemptsMade },
        'Email job failed; it will be retried',
      );
    });
    // One schedule shared by every API instance (upsert is idempotent).
    await this.queue.queue.upsertJobScheduler(
      'reminder-sweeper',
      { every: SWEEP_EVERY_MS },
      { name: 'sweep', data: { kind: 'sweep' } },
    );
  }

  private async run(job: EmailJob): Promise<void> {
    // The 15-minute sweep also releases unpaid card-payment holds whose expiry event was missed.
    if (job.kind === 'sweep') await this.payments.releaseExpiredHolds();
    await this.notifications.handle(job);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
  }
}
