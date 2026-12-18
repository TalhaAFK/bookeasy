import { randomInt, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { STRIPE } from '../src/billing/stripe.provider';
import {
  MAIL_TRANSPORT,
  MemoryTransport,
  type MailMessage,
} from '../src/notifications/mail-transport';
import { FakeStripe } from './fake-stripe';

export const API = '/api/v1';

/** Emails "sent" by the app under test; nothing goes over SMTP. */
export const outbox = new MemoryTransport();

/** The payment provider the app under test talks to; nothing goes to Stripe. */
export const stripe = new FakeStripe('price_integration_pro');

export async function createTestApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAIL_TRANSPORT)
    .useValue(outbox)
    .overrideProvider(STRIPE)
    .useValue(stripe.asClient())
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  return app;
}

/**
 * A cookie-keeping HTTP client with its own client IP, like a separate browser. Tests use
 * unique emails and slugs instead of truncating tables, so they never wipe a dev database.
 */
export function newClient(app: NestExpressApplication): TestAgent {
  const ip = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  return request.agent(app.getHttpServer()).set('X-Forwarded-For', ip);
}

export const unique = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

export interface TestUser {
  client: TestAgent;
  token: string;
  email: string;
  password: string;
}

export async function registerUser(
  app: NestExpressApplication,
  name = 'Test Owner',
): Promise<TestUser> {
  const client = newClient(app);
  const email = `${unique('user')}@example.com`;
  const password = 'correct-horse-battery';
  const res = await client.post(`${API}/auth/register`).send({ name, email, password }).expect(201);
  return { client, token: (res.body as { accessToken: string }).accessToken, email, password };
}

export async function createBusiness(
  user: TestUser,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; slug: string }> {
  const res = await user.client
    .post(`${API}/businesses`)
    .auth(user.token, { type: 'bearer' })
    .send({ name: 'Test Salon', slug: unique('salon'), ...overrides })
    .expect(201);
  return res.body as { id: string; slug: string };
}

/** Waits for the email worker to send a matching email (jobs run in the background). */
export async function waitForEmail(
  match: (email: MailMessage) => boolean,
  timeoutMs = 10_000,
): Promise<MailMessage> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = outbox.sent.find(match);
    if (found) return found;
    if (Date.now() > deadline) {
      const seen = outbox.sent.map((m) => `${m.to.join(',')}: ${m.subject}`).join('\n  ');
      throw new Error(`No matching email within ${timeoutMs} ms. Sent so far:\n  ${seen}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export const sentTo = (address: string) => outbox.sent.filter((m) => m.to.includes(address));
