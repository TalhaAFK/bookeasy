import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { Env } from '../config/env';

/** The Stripe client, or null when billing is off (no STRIPE_SECRET_KEY). */
export const STRIPE = Symbol('STRIPE');
export type StripeClient = Stripe | null;

/**
 * The official Stripe SDK. With STRIPE_API_URL set it talks to a Stripe-compatible server (the
 * local payments sandbox) instead of api.stripe.com; nothing else in the app knows the
 * difference, which is why moving to real Stripe is only a configuration change.
 */
export const stripeProvider: Provider = {
  provide: STRIPE,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): StripeClient => {
    const key = config.get('STRIPE_SECRET_KEY', { infer: true });
    if (!key) return null;
    const apiUrl = config.get('STRIPE_API_URL', { infer: true });
    const target = apiUrl ? new URL(apiUrl) : null;
    return new Stripe(key, {
      maxNetworkRetries: 2,
      timeout: 15_000,
      appInfo: { name: 'BookEasy' },
      ...(target
        ? {
            host: target.hostname,
            port: target.port || (target.protocol === 'https:' ? 443 : 80),
            protocol: target.protocol === 'https:' ? 'https' : 'http',
          }
        : {}),
    });
  },
};
