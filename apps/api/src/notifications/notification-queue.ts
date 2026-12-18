import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, type JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env';
import { REDIS } from '../redis/redis.module';

export const EMAIL_QUEUE = 'emails';

/** One unit of email work. Jobs carry ids only; the worker reads the booking's current state. */
export type EmailJob =
  | { kind: 'booking-created'; bookingId: string }
  | { kind: 'booking-confirmed'; bookingId: string }
  | { kind: 'booking-cancelled'; bookingId: string; by: 'customer' | 'business' }
  | { kind: 'booking-rescheduled'; bookingId: string; startAt: string }
  | { kind: 'reminder'; bookingId: string; startAt: string }
  | { kind: 'sweep' }
  | { kind: 'billing'; businessId: string; event: BillingEmailEvent };

/** Emails to the owner about the business's plan. */
export type BillingEmailEvent = 'limit-reached' | 'payment-failed' | 'pro-started' | 'pro-ended';

const DEFAULTS: JobsOptions = {
  attempts: 6,
  // 10 s, 20 s, 40 s, … about 5 minutes in all: rides out a mail server restart.
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

/**
 * Producer side: booking code calls these after its database write succeeds. Nothing here
 * blocks or fails a request: a booking is valid even if Redis is briefly down, and the
 * reminder sweeper re-creates any reminder that didn't make it into the queue.
 *
 * Job ids are deterministic, so the same event queued twice is sent once.
 */
@Injectable()
export class NotificationQueue implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationQueue.name);
  readonly queue: Queue<EmailJob>;
  private readonly leadMs: number;

  constructor(@Inject(REDIS) redis: Redis, config: ConfigService<Env, true>) {
    this.queue = new Queue<EmailJob>(EMAIL_QUEUE, {
      connection: redis,
      prefix: config.get('QUEUE_PREFIX', { infer: true }),
      defaultJobOptions: DEFAULTS,
    });
    this.leadMs = config.get('REMINDER_LEAD_MINUTES', { infer: true }) * 60_000;
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }

  bookingCreated(booking: { id: string; startAt: Date }): void {
    this.add({ kind: 'booking-created', bookingId: booking.id }, `created-${booking.id}`);
    this.scheduleReminder(booking);
  }

  bookingConfirmed(bookingId: string): void {
    this.add({ kind: 'booking-confirmed', bookingId }, `confirmed-${bookingId}`);
  }

  bookingCancelled(bookingId: string, by: 'customer' | 'business'): void {
    this.add({ kind: 'booking-cancelled', bookingId, by }, `cancelled-${bookingId}`);
  }

  bookingRescheduled(booking: { id: string; startAt: Date }): void {
    const startAt = booking.startAt.toISOString();
    this.add(
      { kind: 'booking-rescheduled', bookingId: booking.id, startAt },
      `rescheduled-${booking.id}-${Date.now()}`,
    );
    this.scheduleReminder(booking);
  }

  /** `key` makes the job id unique per occurrence (a month, an invoice, a subscription). */
  billing(businessId: string, event: BillingEmailEvent, key: string): void {
    this.add({ kind: 'billing', businessId, event }, `billing-${event}-${businessId}-${key}`);
  }

  /**
   * A delayed job that fires `REMINDER_LEAD_MINUTES` before the start. If the booking moves,
   * the old job still fires but finds a different start time and does nothing.
   */
  scheduleReminder(booking: { id: string; startAt: Date }): void {
    const delay = booking.startAt.getTime() - this.leadMs - Date.now();
    if (delay <= 0) return; // booked (or moved) inside the reminder window: no reminder
    this.add(
      { kind: 'reminder', bookingId: booking.id, startAt: booking.startAt.toISOString() },
      reminderJobId(booking),
      { delay },
    );
  }

  /** For the sweeper: a reminder that is due now. */
  enqueueDueReminder(booking: { id: string; startAt: Date }): Promise<unknown> {
    return this.queue.add(
      'reminder',
      { kind: 'reminder', bookingId: booking.id, startAt: booking.startAt.toISOString() },
      { jobId: reminderJobId(booking) },
    );
  }

  private add(job: EmailJob, jobId: string, options: JobsOptions = {}): void {
    this.queue.add(job.kind, job, { jobId, ...options }).catch((error: unknown) => {
      this.logger.error({ err: error, job }, 'Could not queue an email job');
    });
  }
}

function reminderJobId(booking: { id: string; startAt: Date }): string {
  return `reminder-${booking.id}-${booking.startAt.getTime()}`;
}
