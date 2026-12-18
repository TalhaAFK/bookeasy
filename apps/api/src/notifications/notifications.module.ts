import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { EmailWorker } from './email-worker';
import { MAIL_TRANSPORT, SmtpTransport } from './mail-transport';
import { NotificationQueue } from './notification-queue';
import { NotificationsService } from './notifications.service';

/** Booking emails: a queue that booking code writes to, and the worker that sends them. */
@Global()
@Module({
  providers: [
    NotificationQueue,
    NotificationsService,
    EmailWorker,
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new SmtpTransport({
          SMTP_HOST: config.get('SMTP_HOST', { infer: true }),
          SMTP_PORT: config.get('SMTP_PORT', { infer: true }),
          SMTP_SECURE: config.get('SMTP_SECURE', { infer: true }),
          SMTP_USER: config.get('SMTP_USER', { infer: true }),
          SMTP_PASS: config.get('SMTP_PASS', { infer: true }),
        }),
    },
  ],
  exports: [NotificationQueue, NotificationsService],
})
export class NotificationsModule {}
