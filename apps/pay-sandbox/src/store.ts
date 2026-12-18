import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/*
 * The sandbox's records, shaped like the Stripe objects of the same name (only the fields
 * BookEasy and the pages use). Times are Unix seconds, amounts are minor units, as in Stripe.
 */

export interface Price {
  id: string;
  object: 'price';
  active: true;
  currency: string;
  unit_amount: number;
  nickname: string;
  product: string;
  recurring: { interval: 'month'; interval_count: 1 };
  type: 'recurring';
  livemode: false;
  created: number;
  metadata: Record<string, string>;
}

export interface Customer {
  id: string;
  object: 'customer';
  email: string | null;
  name: string | null;
  metadata: Record<string, string>;
  invoice_settings: { default_payment_method: string | null };
  created: number;
  livemode: false;
}

export interface PaymentMethod {
  id: string;
  object: 'payment_method';
  type: 'card';
  customer: string;
  card: { brand: string; last4: string; exp_month: number; exp_year: number };
  created: number;
  livemode: false;
}

/** A business's own payment account (Stripe Connect): customers' payments are paid out to it. */
export interface Account {
  id: string;
  object: 'account';
  type: 'express';
  email: string | null;
  business_profile: { name: string | null };
  metadata: Record<string, string>;
  /** True once onboarding is finished: the account can take payments. */
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  created: number;
  livemode: false;
}

/** A one-time link to the onboarding page for an account. */
export interface AccountLink {
  id: string;
  account: string;
  return_url: string;
  refresh_url: string;
  expires_at: number;
  used: boolean;
}

/** A one-off card payment (Checkout in "payment" mode). */
export interface PaymentIntent {
  id: string;
  object: 'payment_intent';
  amount: number;
  amount_received: number;
  currency: string;
  status: 'succeeded';
  description: string;
  latest_charge: string;
  /** Destination charge: the money goes to this connected account. */
  transfer_data: { destination: string } | null;
  metadata: Record<string, string>;
  created: number;
  livemode: false;
}

export interface Refund {
  id: string;
  object: 'refund';
  amount: number;
  currency: string;
  charge: string;
  payment_intent: string;
  status: 'succeeded';
  reason: string | null;
  metadata: Record<string, string>;
  created: number;
  livemode: false;
}

export interface CheckoutSession {
  id: string;
  object: 'checkout.session';
  mode: 'subscription' | 'payment';
  status: 'open' | 'complete' | 'expired';
  payment_status: 'unpaid' | 'paid';
  customer: string | null;
  customer_email: string | null;
  client_reference_id: string | null;
  metadata: Record<string, string>;
  subscription: string | null;
  payment_intent: string | null;
  success_url: string;
  cancel_url: string | null;
  url: string | null;
  amount_total: number;
  currency: string;
  created: number;
  expires_at: number;
  livemode: false;
  /** Not a Stripe field: what the session will subscribe to, or the one-off payment. */
  sandbox:
    | { kind: 'subscription'; priceId: string; subscriptionMetadata: Record<string, string> }
    | {
        kind: 'payment';
        name: string;
        destination: string | null;
        paymentMetadata: Record<string, string>;
      };
}

export interface PortalSession {
  id: string;
  object: 'billing_portal.session';
  customer: string;
  return_url: string | null;
  url: string;
  created: number;
  livemode: false;
}

export interface SubscriptionItem {
  id: string;
  object: 'subscription_item';
  price: Price;
  quantity: number;
  subscription: string;
  current_period_start: number;
  current_period_end: number;
  created: number;
  metadata: Record<string, string>;
}

export type SubscriptionStatus = 'active' | 'past_due' | 'canceled';

export interface Subscription {
  id: string;
  object: 'subscription';
  customer: string;
  status: SubscriptionStatus;
  cancel_at_period_end: boolean;
  cancel_at: number | null;
  canceled_at: number | null;
  ended_at: number | null;
  created: number;
  start_date: number;
  default_payment_method: string | null;
  latest_invoice: string | null;
  metadata: Record<string, string>;
  items: { object: 'list'; data: SubscriptionItem[]; has_more: false; url: string };
  currency: string;
  livemode: false;
}

export interface Invoice {
  id: string;
  object: 'invoice';
  number: string;
  customer: string;
  customer_email: string | null;
  status: 'open' | 'paid';
  billing_reason: 'subscription_create' | 'subscription_cycle';
  amount_due: number;
  amount_paid: number;
  amount_remaining: number;
  currency: string;
  period_start: number;
  period_end: number;
  attempt_count: number;
  parent: {
    type: 'subscription_details';
    subscription_details: { subscription: string; metadata: Record<string, string> };
  };
  created: number;
  livemode: false;
}

/** A card payment attempt, as listed on the sandbox's Payments tab (Stripe: a charge). */
export interface Charge {
  id: string;
  object: 'charge';
  amount: number;
  currency: string;
  status: 'succeeded' | 'failed';
  failure_message: string | null;
  customer: string | null;
  invoice: string | null;
  payment_intent: string | null;
  payment_method: string | null;
  /** The connected account the money went to (customer payments to a business). */
  destination: string | null;
  refunded: boolean;
  amount_refunded: number;
  card: { brand: string; last4: string };
  description: string;
  created: number;
  livemode: false;
}

export interface Event {
  id: string;
  object: 'event';
  api_version: string;
  created: number;
  type: string;
  data: { object: unknown; previous_attributes?: Record<string, unknown> };
  livemode: false;
  pending_webhooks: number;
  request: { id: null; idempotency_key: null };
}

export interface Delivery {
  at: number;
  status: number | null;
  error: string | null;
  ms: number;
}

export interface EventRecord {
  event: Event;
  deliveries: Delivery[];
}

export interface State {
  customers: Record<string, Customer>;
  paymentMethods: Record<string, PaymentMethod>;
  checkoutSessions: Record<string, CheckoutSession>;
  portalSessions: Record<string, PortalSession>;
  subscriptions: Record<string, Subscription>;
  invoices: Record<string, Invoice>;
  charges: Record<string, Charge>;
  accounts: Record<string, Account>;
  accountLinks: Record<string, AccountLink>;
  paymentIntents: Record<string, PaymentIntent>;
  refunds: Record<string, Refund>;
  events: Record<string, EventRecord>;
  /** Replays of POSTs that carried an Idempotency-Key, as Stripe does for 24 hours. */
  idempotency: Record<string, { status: number; body: unknown; at: number }>;
  invoiceCount: number;
  /** Bumped on every change; the dashboard reloads when it moves. */
  version: number;
}

const empty = (): State => ({
  customers: {},
  paymentMethods: {},
  checkoutSessions: {},
  portalSessions: {},
  subscriptions: {},
  invoices: {},
  charges: {},
  accounts: {},
  accountLinks: {},
  paymentIntents: {},
  refunds: {},
  events: {},
  idempotency: {},
  invoiceCount: 0,
  version: 0,
});

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Stripe-looking ids: a type prefix and random characters. */
export function newId(prefix: string, length = 24): string {
  const bytes = randomBytes(length);
  let id = '';
  for (const byte of bytes) id += ALPHABET[byte % ALPHABET.length];
  return `${prefix}_${id}`;
}

export const now = (): number => Math.floor(Date.now() / 1000);

/** All records in memory, written to a JSON file after every change (null: memory only). */
export class Store {
  state: State;
  private readonly file: string | null;

  constructor(file: string | null) {
    this.file = file;
    this.state = file ? load(file) : empty();
  }

  /** Every change goes through here, so it is saved and the dashboard notices. */
  change<T>(fn: (state: State) => T): T {
    const result = fn(this.state);
    this.state.version++;
    this.save();
    return result;
  }

  reset(): void {
    const version = this.state.version + 1;
    this.state = { ...empty(), version };
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state));
    renameSync(tmp, this.file);
  }
}

function load(file: string): State {
  try {
    return { ...empty(), ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<State>) };
  } catch {
    return empty();
  }
}
