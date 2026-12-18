import { validateEnv } from './env';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/bookeasy',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('applies defaults for optional variables', () => {
    const env = validateEnv(valid);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      LOG_LEVEL: 'info',
      WEB_ORIGIN: 'http://localhost:3000',
      TRUST_PROXY_HOPS: 0,
    });
  });

  it('defaults email to the local Mailpit inbox and runs the worker', () => {
    expect(validateEnv(valid)).toMatchObject({
      SMTP_HOST: 'localhost',
      SMTP_PORT: 1025,
      SMTP_SECURE: false,
      MAIL_FROM: 'bookings@bookeasy.local',
      EMAIL_WORKER: true,
      REMINDER_LEAD_MINUTES: 1440,
    });
  });

  it('leaves billing off unless a Stripe key is set, and then needs the rest', () => {
    const env = validateEnv({ ...valid, STRIPE_SECRET_KEY: '', STRIPE_API_URL: '' });
    expect(env.STRIPE_SECRET_KEY).toBeUndefined();
    expect(env.STRIPE_API_URL).toBeUndefined();
    expect(env).toMatchObject({ FREE_PLAN_MAX_STAFF: 1, FREE_PLAN_MONTHLY_BOOKINGS: 50 });
    expect(() => validateEnv({ ...valid, STRIPE_SECRET_KEY: 'sk_test_1' })).toThrow(
      /STRIPE_WEBHOOK_SECRET[\s\S]*STRIPE_PRICE_PRO/,
    );
    expect(() => validateEnv({ ...valid, STRIPE_SECRET_KEY: 'pk_test_1' })).toThrow(
      /STRIPE_SECRET_KEY/,
    );
  });

  it('refuses live keys with a custom Stripe API URL in production', () => {
    const stripe = {
      STRIPE_SECRET_KEY: 'sk_live_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
      STRIPE_PRICE_PRO: 'price_1',
      STRIPE_API_URL: 'http://localhost:8026',
    };
    expect(() => validateEnv({ ...valid, ...stripe, NODE_ENV: 'production' })).toThrow(
      /STRIPE_API_URL/,
    );
    const test = { ...stripe, STRIPE_SECRET_KEY: 'sk_test_1', NODE_ENV: 'production' };
    expect(validateEnv({ ...valid, ...test }).STRIPE_API_URL).toBe('http://localhost:8026');
  });

  it('reads "false" as false, not as a non-empty string', () => {
    const env = validateEnv({ ...valid, SMTP_SECURE: 'true', EMAIL_WORKER: 'false' });
    expect(env.SMTP_SECURE).toBe(true);
    expect(env.EMAIL_WORKER).toBe(false);
    expect(() => validateEnv({ ...valid, EMAIL_WORKER: 'yes' })).toThrow(/EMAIL_WORKER/);
  });

  it('coerces numeric strings from the environment', () => {
    expect(validateEnv({ ...valid, PORT: '8080' }).PORT).toBe(8080);
  });

  it('rejects a missing DATABASE_URL with a readable message', () => {
    expect(() => validateEnv({ REDIS_URL: valid.REDIS_URL })).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-postgres database URL', () => {
    expect(() => validateEnv({ ...valid, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects a short JWT secret', () => {
    expect(() => validateEnv({ ...valid, JWT_ACCESS_SECRET: 'too-short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });
});
