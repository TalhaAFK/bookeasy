import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';

/**
 * Just enough of the Stripe client for BillingService, in memory, so integration tests never
 * call out. Webhook signing and verification are the real SDK's.
 */
export class FakeStripe {
  readonly webhooks = new Stripe('sk_test_integration').webhooks;
  readonly customersById = new Map<string, Stripe.Customer>();
  readonly subscriptionsById = new Map<string, Stripe.Subscription>();
  readonly accountsById = new Map<string, Stripe.Account>();
  readonly sessionsById = new Map<string, Stripe.Checkout.Session>();
  readonly calls = {
    customersCreate: 0,
    sessionsCreate: [] as Stripe.Checkout.SessionCreateParams[],
    refunds: [] as Stripe.RefundCreateParams[],
    expired: [] as string[],
  };
  /** Makes refunds.create fail, as if Stripe were down. */
  failRefunds = false;
  constructor(private readonly priceId: string) {}

  /** The object handed to Nest in place of `new Stripe(...)`. */
  asClient(): Stripe {
    return this as unknown as Stripe;
  }

  /** Unique across runs: tests share the database with earlier runs and the dev server. */
  private nextId(prefix: string): string {
    return `${prefix}_fake${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  }

  readonly customers = {
    create: (params: Stripe.CustomerCreateParams) => {
      this.calls.customersCreate++;
      const customer = {
        id: this.nextId('cus'),
        object: 'customer',
        email: params.email ?? null,
        name: params.name ?? null,
        metadata: params.metadata ?? {},
      } as unknown as Stripe.Customer;
      this.customersById.set(customer.id, customer);
      return Promise.resolve(customer);
    },
  };

  readonly checkout = {
    sessions: {
      create: (params: Stripe.Checkout.SessionCreateParams) => {
        this.calls.sessionsCreate.push(params);
        const id = this.nextId('cs_test');
        const session = {
          id,
          object: 'checkout.session',
          mode: params.mode ?? 'subscription',
          status: 'open',
          payment_status: 'unpaid',
          payment_intent: null,
          metadata: params.metadata ?? {},
          url: `https://pay.test/checkout/${id}`,
        } as unknown as Stripe.Checkout.Session;
        this.sessionsById.set(id, session);
        return Promise.resolve(structuredClone(session));
      },
      retrieve: (id: string) => {
        const session = this.sessionsById.get(id);
        return session
          ? Promise.resolve(structuredClone(session))
          : Promise.reject(new Error(`No such checkout.session: ${id}`));
      },
      expire: (id: string) => {
        const session = this.sessionsById.get(id);
        if (!session || session.status !== 'open') {
          return Promise.reject(new Error('Only open Checkout Sessions can be expired'));
        }
        this.calls.expired.push(id);
        Object.assign(session, { status: 'expired', url: null });
        return Promise.resolve(structuredClone(session));
      },
    },
  };

  readonly accounts = {
    create: (params: Stripe.AccountCreateParams) => {
      const account = {
        id: this.nextId('acct'),
        object: 'account',
        email: params.email ?? null,
        metadata: params.metadata ?? {},
        charges_enabled: false,
      } as unknown as Stripe.Account;
      this.accountsById.set(account.id, account);
      return Promise.resolve(structuredClone(account));
    },
    retrieve: (id: string) => {
      const account = this.accountsById.get(id);
      return account
        ? Promise.resolve(structuredClone(account))
        : Promise.reject(new Error(`No such account: ${id}`));
    },
  };

  readonly accountLinks = {
    create: (params: Stripe.AccountLinkCreateParams) =>
      Promise.resolve({
        object: 'account_link',
        url: `https://pay.test/connect/${params.account}`,
      } as Stripe.AccountLink),
  };

  readonly refunds = {
    create: (params: Stripe.RefundCreateParams) => {
      if (this.failRefunds) return Promise.reject(new Error('Stripe is down'));
      this.calls.refunds.push(params);
      return Promise.resolve({
        id: this.nextId('re'),
        object: 'refund',
        status: 'succeeded',
      } as Stripe.Refund);
    },
  };

  /** The business finished (or lost) onboarding. */
  setAccountReady(id: string, ready: boolean): Stripe.Account {
    const account = this.accountsById.get(id)!;
    Object.assign(account, { charges_enabled: ready });
    return structuredClone(account);
  }

  /** The customer paid on the checkout page; returns the session as the webhook carries it. */
  completePayment(id: string): Stripe.Checkout.Session {
    const session = this.sessionsById.get(id)!;
    Object.assign(session, {
      status: 'complete',
      payment_status: 'paid',
      payment_intent: this.nextId('pi'),
      url: null,
    });
    return structuredClone(session);
  }

  readonly billingPortal = {
    sessions: {
      create: (params: Stripe.BillingPortal.SessionCreateParams) =>
        Promise.resolve({
          id: this.nextId('bps'),
          url: `https://pay.test/portal/${params.customer}`,
        } as Stripe.BillingPortal.Session),
    },
  };

  readonly prices = {
    retrieve: (id: string) =>
      Promise.resolve({
        id,
        unit_amount: 1500,
        currency: 'usd',
        recurring: { interval: 'month' },
      } as Stripe.Price),
  };

  readonly subscriptions = {
    retrieve: (id: string) => {
      const sub = this.subscriptionsById.get(id);
      return sub
        ? Promise.resolve(structuredClone(sub))
        : Promise.reject(new Error(`No such subscription: ${id}`));
    },
    list: (params: Stripe.SubscriptionListParams) => {
      const data = [...this.subscriptionsById.values()]
        .filter((s) => s.customer === params.customer)
        .reverse()
        .slice(0, params.limit ?? 10);
      return Promise.resolve({ object: 'list', data: structuredClone(data), has_more: false });
    },
  };

  /** What Stripe would hold after the customer paid (or after later changes). */
  setSubscription(
    customer: string,
    businessId: string,
    fields: Partial<Pick<Stripe.Subscription, 'status' | 'cancel_at_period_end'>> & {
      id?: string;
    } = {},
  ): Stripe.Subscription {
    const id = fields.id ?? this.nextId('sub');
    const previous = this.subscriptionsById.get(id);
    const end = Math.floor(Date.now() / 1000) + 30 * 86400;
    const sub = {
      id,
      object: 'subscription',
      customer,
      status: fields.status ?? previous?.status ?? 'active',
      cancel_at_period_end: fields.cancel_at_period_end ?? previous?.cancel_at_period_end ?? false,
      metadata: { businessId },
      items: { object: 'list', data: [{ price: { id: this.priceId }, current_period_end: end }] },
    } as unknown as Stripe.Subscription;
    this.subscriptionsById.set(id, sub);
    return sub;
  }

  /** A signed webhook call, as Stripe would send it. */
  signedEvent(
    type: string,
    object: object,
    id = this.nextId('evt'),
  ): { body: string; signature: string } {
    const body = JSON.stringify({
      id,
      object: 'event',
      type,
      data: { object },
      created: Math.floor(Date.now() / 1000),
    });
    const signature = this.webhooks.generateTestHeaderString({
      payload: body,
      secret: 'whsec_integration',
    });
    return { body, signature };
  }
}
