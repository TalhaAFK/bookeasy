import { z } from 'zod';

/**
 * Every environment variable the API reads is declared here. The app refuses to boot
 * if any of them is missing or malformed, so misconfiguration fails at deploy time
 * instead of at the first request that needs the value.
 */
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
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
