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
  readonly calls = {
    customersCreate: 0,
    sessionsCreate: [] as Stripe.Checkout.SessionCreateParams[],
  };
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
        return Promise.resolve({
          id,
          url: `https://pay.test/checkout/${id}`,
        } as Stripe.Checkout.Session);
      },
    },
  };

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
