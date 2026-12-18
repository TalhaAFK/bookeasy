import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox } from './server.ts';

/*
 * BookEasy payments sandbox: a local stand-in for Stripe, like Mailpit is for email.
 * It reads the repo's root .env, so it shares STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_PRO with
 * the API without copying them.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;

const port = Number(env.PAY_SANDBOX_PORT ?? 8026);
const host = env.PAY_SANDBOX_HOST ?? '127.0.0.1';
const publicUrl = env.PAY_SANDBOX_PUBLIC_URL ?? `http://localhost:${port}`;
const webhookUrl =
  env.PAY_SANDBOX_WEBHOOK_URL ?? `http://localhost:${env.PORT ?? 4000}/api/v1/webhooks/stripe`;

const { server } = createSandbox({
  publicUrl,
  webhookUrl,
  webhookSecret: env.STRIPE_WEBHOOK_SECRET || 'whsec_bookeasy_local_sandbox',
  price: {
    id: env.STRIPE_PRICE_PRO || 'price_bookeasy_pro_monthly',
    amount: Number(env.PAY_SANDBOX_PRO_AMOUNT ?? 1500),
    currency: env.PAY_SANDBOX_CURRENCY ?? 'usd',
    name: 'BookEasy Pro',
  },
  dataFile:
    env.PAY_SANDBOX_DATA === 'memory'
      ? null
      : (env.PAY_SANDBOX_DATA ?? join(root, 'apps/pay-sandbox/.data/state.json')),
});

server.listen(port, host, () => {
  console.log(
    `Payments sandbox on ${publicUrl} (Stripe API at ${publicUrl}/v1, webhooks to ${webhookUrl})`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
