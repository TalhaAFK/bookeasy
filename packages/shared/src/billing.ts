import type { Plan } from './plans.js';

/**
 * Stripe's subscription states, as BookEasy shows them. `past_due` keeps Pro while Stripe
 * retries the card; `canceled`, `unpaid` and `incomplete_expired` mean the business is on Free.
 */
export type SubscriptionStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'unpaid'
  | 'canceled'
  | 'incomplete'
  | 'incomplete_expired'
  | 'paused';

/** The business's plan, its usage this month and its Pro subscription, for the billing page. */
export interface BillingDto {
  plan: Plan;
  /** False when the server has no payment provider configured: upgrading is unavailable. */
  enabled: boolean;
  /** True when payments go to the local test payments site instead of a real provider. */
  sandbox: boolean;
  /** Where the test payments site is, when `sandbox` is true. */
  sandboxUrl: string | null;
  limits: { maxStaff: number | null; maxOnlineBookingsPerMonth: number | null };
  usage: {
    /** Calendar month in the business's time zone, e.g. "2026-12". */
    period: string;
    onlineBookings: number;
    activeStaff: number;
  };
  subscription: {
    status: SubscriptionStatus;
    /** When the current paid period ends (the next renewal, or the end date if cancelling). */
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  /** The Pro price as the payment provider has it; null when billing is off or unreachable. */
  proPrice: { amountMinor: number; currency: string; interval: string } | null;
}

/** Where to send the browser next: the provider's checkout or billing portal page. */
export interface BillingRedirectDto {
  url: string;
}
