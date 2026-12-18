import { z } from 'zod';

/**
 * Every environment variable the API reads is declared here. The app refuses to boot
 * if any of them is missing or malformed, so misconfiguration fails at deploy time
 * instead of at the first request that needs the value.
 */
/** "true"/"false" from the environment (z.coerce.boolean would turn "false" into true). */
const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Browser origin allowed by CORS (the Next.js app). */
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  /** Number of reverse proxies in front of the API, so req.ip is the real client IP. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  /** HMAC secret for access tokens. Generate with: openssl rand -base64 48 */
  JWT_ACCESS_SECRET: z.string().min(32, 'Use at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),

  // --- Email (SMTP). Defaults point at Mailpit, the local test inbox (http://localhost:8025).
  // For a real provider (Gmail, Brevo, …) set these five; see README → Emails.
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  /** true for implicit TLS (port 465); false uses STARTTLS when the server offers it (587). */
  SMTP_SECURE: booleanString.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** Sender address. Emails show "<Business name> via BookEasy" as the name. */
  MAIL_FROM: z.email().default('bookings@bookeasy.local'),

  // --- Background jobs (BullMQ on Redis)
  /** Run the email worker in this process. Turn off to run it elsewhere. */
  EMAIL_WORKER: booleanString.default(true),
  /** Namespace for queue keys, so tests don't share queues with a running dev server. */
  QUEUE_PREFIX: z.string().min(1).default('bookeasy'),
  /** How long before an appointment the reminder email goes out. */
  REMINDER_LEAD_MINUTES: z.coerce
    .number()
    .int()
    .positive()
    .default(24 * 60),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
