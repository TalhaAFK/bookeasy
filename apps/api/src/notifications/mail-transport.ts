import { Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../config/env';

export interface MailAddress {
  name: string;
  address: string;
}

export interface MailMessage {
  from: MailAddress;
  to: string[];
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
}

/** Sends one email. Throwing makes the queue retry the job later. */
export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

/**
 * Plain SMTP, which every provider accepts: Mailpit locally (catches everything, nothing leaves
 * the machine), Gmail, Brevo, SES, … in production. Switching is configuration only.
 */
export class SmtpTransport implements MailTransport {
  private readonly logger = new Logger(SmtpTransport.name);
  private readonly transporter: Transporter;

  constructor(
    env: Pick<Env, 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_SECURE' | 'SMTP_USER' | 'SMTP_PASS'>,
  ) {
    this.transporter = createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
      // Fail fast and let the queue retry, instead of holding a worker slot for minutes.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(message: MailMessage): Promise<void> {
    const info = (await this.transporter.sendMail(message)) as { messageId?: string };
    this.logger.log(`Sent "${message.subject}" to ${message.to.join(', ')} (${info.messageId})`);
  }
}

/** Keeps sent emails in memory, for tests. */
export class MemoryTransport implements MailTransport {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}
