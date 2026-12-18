import { checkCard, DECLINE_MESSAGES, TEST_CARDS, type CardInput, type TestCard } from './cards.ts';
import {
  newId,
  now,
  type Charge,
  type CheckoutSession,
  type Customer,
  type EventRecord,
  type Invoice,
  type PaymentMethod,
  type Price,
  type State,
  type Store,
  type Subscription,
} from './store.ts';
import type { WebhookSender } from './webhooks.ts';

export const API_VERSION = '2026-11-18.endive';

export interface SandboxConfig {
  /** Where the sandbox's own pages are, e.g. http://localhost:8026 */
  publicUrl: string;
  prices: Price[];
}

export type PayResult =
  | { ok: true; redirect: string }
  | { ok: false; field: 'number' | 'expiry' | 'cvc' | 'email' | 'form'; message: string };

/** Stripe's error shape and HTTP status, thrown by operations and returned by the API. */
export class StripeError extends Error {
  readonly status: number;
  readonly type: string;
  readonly code: string | undefined;
  readonly param: string | undefined;

  constructor(
    status: number,
    message: string,
    options: { code?: string; param?: string; type?: string } = {},
  ) {
    super(message);
    this.status = status;
    this.type = options.type ?? 'invalid_request_error';
    this.code = options.code;
    this.param = options.param;
  }

  static missing(kind: string, id: string, param = 'id'): StripeError {
    return new StripeError(404, `No such ${kind}: '${id}'`, { code: 'resource_missing', param });
  }
}

/**
 * The simulated payment provider: customers, Checkout, subscriptions that renew, invoices,
 * card payments and the events Stripe would send for each. Every state change emits the same
 * event types Stripe does, in the same order.
 */
export class Sandbox {
  readonly store: Store;
  readonly webhooks: WebhookSender;
  readonly config: SandboxConfig;

  constructor(store: Store, webhooks: WebhookSender, config: SandboxConfig) {
    this.store = store;
    this.webhooks = webhooks;
    this.config = config;
  }

  get state(): State {
    return this.store.state;
  }

  price(id: string): Price {
    const price = this.config.prices.find((p) => p.id === id);
    if (!price) throw StripeError.missing('price', id);
    return price;
  }

  customer(id: string): Customer {
    const customer = this.state.customers[id];
    if (!customer) throw StripeError.missing('customer', id, 'customer');
    return customer;
  }

  subscription(id: string): Subscription {
    const sub = this.state.subscriptions[id];
    if (!sub) throw StripeError.missing('subscription', id);
    return sub;
  }

  createCustomer(input: {
    email?: string;
    name?: string;
    metadata?: Record<string, string>;
  }): Customer {
    return this.store.change((state) => {
      const customer: Customer = {
        id: newId('cus', 14),
        object: 'customer',
        email: input.email ?? null,
        name: input.name ?? null,
        metadata: input.metadata ?? {},
        invoice_settings: { default_payment_method: null },
        created: now(),
        livemode: false,
      };
      state.customers[customer.id] = customer;
      this.emit('customer.created', customer);
      return customer;
    });
  }

  createCheckoutSession(input: {
    customer?: string;
    customerEmail?: string;
    clientReferenceId?: string;
    priceId: string;
    successUrl: string;
    cancelUrl?: string;
    metadata: Record<string, string>;
    subscriptionMetadata: Record<string, string>;
  }): CheckoutSession {
    const price = this.price(input.priceId);
    if (input.customer) this.customer(input.customer);
    return this.store.change((state) => {
      const id = newId('cs_test', 58);
      const session: CheckoutSession = {
        id,
        object: 'checkout.session',
        mode: 'subscription',
        status: 'open',
        payment_status: 'unpaid',
        customer: input.customer ?? null,
        customer_email: input.customerEmail ?? null,
        client_reference_id: input.clientReferenceId ?? null,
        metadata: input.metadata,
        subscription: null,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl ?? null,
        url: `${this.config.publicUrl}/checkout/${id}`,
        amount_total: price.unit_amount,
        currency: price.currency,
        created: now(),
        expires_at: now() + 24 * 3600,
        livemode: false,
        sandbox: { priceId: price.id, subscriptionMetadata: input.subscriptionMetadata },
      };
      state.checkoutSessions[id] = session;
      return session;
    });
  }

  checkoutSession(id: string): CheckoutSession {
    const session = this.state.checkoutSessions[id];
    if (!session) throw StripeError.missing('checkout.session', id);
    if (session.status === 'open' && session.expires_at < now()) {
      this.store.change(() => {
        session.status = 'expired';
        session.url = null;
        this.emit('checkout.session.expired', session);
      });
    }
    return session;
  }

  /** The customer pressed "Subscribe" on the checkout page. */
  payCheckout(sessionId: string, form: CardInput & { email: string; name: string }): PayResult {
    const session = this.checkoutSession(sessionId);
    if (session.status !== 'open') {
      return {
        ok: false,
        field: 'form',
        message: 'This checkout page has expired or was already paid.',
      };
    }
    const email = session.customer ? this.customer(session.customer).email : form.email.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, field: 'email', message: 'Your email address is invalid.' };
    }
    const check = checkCard(form);
    if (!check.ok) return check;
    const price = this.price(session.sandbox.priceId);

    return this.store.change(() => {
      const customer = session.customer
        ? this.customer(session.customer)
        : this.createCustomer({ email, name: form.name || undefined });
      session.customer = customer.id;
      const decline = declineMessage(check.card, 'first');
      if (decline) {
        this.recordCharge({
          customer,
          card: check.card,
          amount: price.unit_amount,
          currency: price.currency,
          invoice: '',
          paymentMethod: '',
          failure: decline,
          description: `Checkout for ${price.nickname}`,
        });
        return { ok: false, field: 'number', message: decline };
      }

      const pm = this.attachCard(customer, check.card, check.expMonth, check.expYear);
      const start = now();
      const sub: Subscription = {
        id: newId('sub', 24),
        object: 'subscription',
        customer: customer.id,
        status: 'active',
        cancel_at_period_end: false,
        cancel_at: null,
        canceled_at: null,
        ended_at: null,
        created: start,
        start_date: start,
        default_payment_method: pm.id,
        latest_invoice: null,
        metadata: session.sandbox.subscriptionMetadata,
        items: { object: 'list', data: [], has_more: false, url: '' },
        currency: price.currency,
        livemode: false,
      };
      sub.items = {
        object: 'list',
        data: [
          {
            id: newId('si', 14),
            object: 'subscription_item',
            price,
            quantity: 1,
            subscription: sub.id,
            current_period_start: start,
            current_period_end: addMonth(start),
            created: start,
            metadata: {},
          },
        ],
        has_more: false,
        url: `/v1/subscription_items?subscription=${sub.id}`,
      };
      this.state.subscriptions[sub.id] = sub;
      const invoice = this.createInvoice(sub, 'subscription_create');
      this.charge(invoice, customer, pm, check.card, price.nickname);

      session.status = 'complete';
      session.payment_status = 'paid';
      session.customer = customer.id;
      session.customer_email = email;
      session.subscription = sub.id;
      session.url = null;

      // The order Stripe sends them in.
      this.emit('customer.subscription.created', sub);
      this.emit('invoice.created', invoice);
      this.emit('invoice.finalized', invoice);
      this.emit('invoice.paid', invoice);
      this.emit('invoice.payment_succeeded', invoice);
      this.emit('checkout.session.completed', session);
      return {
        ok: true,
        redirect: session.success_url.replace('{CHECKOUT_SESSION_ID}', session.id),
      };
    });
  }

  createPortalSession(input: { customer: string; returnUrl?: string }) {
    this.customer(input.customer);
    return this.store.change((state) => {
      const id = newId('bps', 24);
      const session = {
        id,
        object: 'billing_portal.session' as const,
        customer: input.customer,
        return_url: input.returnUrl ?? null,
        url: `${this.config.publicUrl}/portal/${id}`,
        created: now(),
        livemode: false as const,
      };
      state.portalSessions[id] = session;
      return session;
    });
  }

  /** Portal "Cancel plan" (true) and "Don't cancel" (false). */
  setCancelAtPeriodEnd(subId: string, cancel: boolean): Subscription {
    const sub = this.subscription(subId);
    if (sub.status === 'canceled')
      throw new StripeError(400, 'This subscription has already ended.');
    return this.store.change(() => {
      const previous = { cancel_at_period_end: sub.cancel_at_period_end, cancel_at: sub.cancel_at };
      sub.cancel_at_period_end = cancel;
      sub.cancel_at = cancel ? periodEnd(sub) : null;
      sub.canceled_at = cancel ? now() : null;
      this.emit('customer.subscription.updated', sub, previous);
      return sub;
    });
  }

  /** Ends the subscription now (dashboard "Cancel now", or DELETE /v1/subscriptions/:id). */
  cancelNow(subId: string): Subscription {
    const sub = this.subscription(subId);
    if (sub.status === 'canceled') return sub;
    return this.store.change(() => {
      sub.status = 'canceled';
      sub.canceled_at = sub.canceled_at ?? now();
      sub.ended_at = now();
      this.emit('customer.subscription.deleted', sub);
      return sub;
    });
  }

  /**
   * Pretends the billing period is over: charges the card for the next month, or ends the
   * subscription if it was set to cancel. A failed renewal makes it past_due; a second failure
   * in a row ends it (Stripe's default after its retries run out).
   */
  renew(subId: string): Subscription {
    const sub = this.subscription(subId);
    if (sub.status === 'canceled')
      throw new StripeError(400, 'This subscription has already ended.');
    return this.store.change(() => {
      if (sub.cancel_at_period_end) {
        sub.status = 'canceled';
        sub.ended_at = periodEnd(sub);
        this.emit('customer.subscription.deleted', sub);
        return sub;
      }
      const item = sub.items.data[0]!;
      const previous = {
        status: sub.status,
        items: structuredClone(sub.items),
        latest_invoice: sub.latest_invoice,
      };
      const customer = this.customer(sub.customer);
      const pm = sub.default_payment_method
        ? this.state.paymentMethods[sub.default_payment_method]
        : undefined;
      const card = pm ? cardFor(pm) : undefined;
      if (sub.status === 'active') {
        item.current_period_start = item.current_period_end;
        item.current_period_end = addMonth(item.current_period_end);
      }
      const invoice =
        sub.status === 'past_due' &&
        sub.latest_invoice &&
        this.state.invoices[sub.latest_invoice]?.status === 'open'
          ? this.state.invoices[sub.latest_invoice]!
          : this.createInvoice(sub, 'subscription_cycle');
      if (invoice.attempt_count === 0) {
        this.emit('invoice.created', invoice);
        this.emit('invoice.finalized', invoice);
      }
      const failure = !pm || !card ? 'No card on file.' : declineMessage(card, 'renewal');
      if (failure || !pm || !card) {
        invoice.attempt_count++;
        if (pm && card) {
          this.recordCharge({
            customer,
            card,
            amount: invoice.amount_due,
            currency: invoice.currency,
            invoice: invoice.id,
            paymentMethod: pm.id,
            failure: failure ?? 'Your card was declined.',
            description: `Renewal of ${item.price.nickname}`,
          });
        }
        this.emit('invoice.payment_failed', invoice);
        if (sub.status === 'past_due') {
          sub.status = 'canceled';
          sub.canceled_at = now();
          sub.ended_at = now();
          this.emit('customer.subscription.deleted', sub);
        } else {
          sub.status = 'past_due';
          this.emit('customer.subscription.updated', sub, previous);
        }
        return sub;
      }
      this.charge(invoice, customer, pm, card, item.price.nickname);
      sub.status = 'active';
      this.emit('invoice.paid', invoice);
      this.emit('invoice.payment_succeeded', invoice);
      this.emit('customer.subscription.updated', sub, previous);
      return sub;
    });
  }

  /** Portal "Update card". Retries an unpaid renewal with the new card straight away. */
  updateCard(customerId: string, input: CardInput): PayResult {
    const customer = this.customer(customerId);
    const check = checkCard(input);
    if (!check.ok) return check;
    const decline = declineMessage(check.card, 'first');
    if (decline) return { ok: false, field: 'number', message: decline };
    return this.store.change(() => {
      const pm = this.attachCard(customer, check.card, check.expMonth, check.expYear);
      for (const sub of Object.values(this.state.subscriptions)) {
        if (sub.customer !== customer.id || sub.status === 'canceled') continue;
        sub.default_payment_method = pm.id;
        if (sub.status === 'past_due') {
          // Collect the open invoice with the new card (a renewal attempt that doesn't move the period).
          this.renewPastDue(sub, pm, check.card, customer);
        }
      }
      return { ok: true, redirect: '' };
    });
  }

  private renewPastDue(
    sub: Subscription,
    pm: PaymentMethod,
    card: TestCard,
    customer: Customer,
  ): void {
    const invoice = sub.latest_invoice ? this.state.invoices[sub.latest_invoice] : undefined;
    if (!invoice || invoice.status !== 'open') return;
    const failure = declineMessage(card, 'renewal');
    if (failure) return; // a fail-later card can't settle a renewal; it stays past_due
    const previous = { status: sub.status };
    this.charge(invoice, customer, pm, card, sub.items.data[0]!.price.nickname);
    sub.status = 'active';
    this.emit('invoice.paid', invoice);
    this.emit('invoice.payment_succeeded', invoice);
    this.emit('customer.subscription.updated', sub, previous);
  }

  resend(eventId: string): void {
    const record = this.state.events[eventId];
    if (!record) throw StripeError.missing('event', eventId);
    this.webhooks.send(record);
  }

  private attachCard(
    customer: Customer,
    card: TestCard,
    expMonth: number,
    expYear: number,
  ): PaymentMethod {
    const pm: PaymentMethod = {
      id: newId('pm', 24),
      object: 'payment_method',
      type: 'card',
      customer: customer.id,
      card: {
        brand: card.brand,
        last4: card.number.slice(-4),
        exp_month: expMonth,
        exp_year: expYear,
      },
      created: now(),
      livemode: false,
    };
    this.state.paymentMethods[pm.id] = pm;
    const previous = { invoice_settings: { ...customer.invoice_settings } };
    customer.invoice_settings.default_payment_method = pm.id;
    this.emit('payment_method.attached', pm);
    this.emit('customer.updated', customer, previous);
    return pm;
  }

  private createInvoice(sub: Subscription, reason: Invoice['billing_reason']): Invoice {
    const item = sub.items.data[0]!;
    const customer = this.customer(sub.customer);
    this.state.invoiceCount++;
    const invoice: Invoice = {
      id: newId('in', 24),
      object: 'invoice',
      number: `SANDBOX-${String(this.state.invoiceCount).padStart(4, '0')}`,
      customer: sub.customer,
      customer_email: customer.email,
      status: 'open',
      billing_reason: reason,
      amount_due: item.price.unit_amount,
      amount_paid: 0,
      amount_remaining: item.price.unit_amount,
      currency: item.price.currency,
      period_start: item.current_period_start,
      period_end: item.current_period_end,
      attempt_count: 0,
      parent: {
        type: 'subscription_details',
        subscription_details: { subscription: sub.id, metadata: { ...sub.metadata } },
      },
      created: now(),
      livemode: false,
    };
    this.state.invoices[invoice.id] = invoice;
    sub.latest_invoice = invoice.id;
    return invoice;
  }

  private charge(
    invoice: Invoice,
    customer: Customer,
    pm: PaymentMethod,
    card: TestCard,
    what: string,
  ): void {
    invoice.attempt_count++;
    invoice.status = 'paid';
    invoice.amount_paid = invoice.amount_due;
    invoice.amount_remaining = 0;
    this.recordCharge({
      customer,
      card,
      amount: invoice.amount_due,
      currency: invoice.currency,
      invoice: invoice.id,
      paymentMethod: pm.id,
      failure: null,
      description:
        invoice.billing_reason === 'subscription_create'
          ? `Subscription to ${what}`
          : `Renewal of ${what}`,
    });
  }

  private recordCharge(input: {
    customer: Customer;
    card: TestCard;
    amount: number;
    currency: string;
    invoice: string;
    paymentMethod: string;
    failure: string | null;
    description: string;
  }): void {
    const charge: Charge = {
      id: newId('ch', 24),
      object: 'charge',
      amount: input.amount,
      currency: input.currency,
      status: input.failure ? 'failed' : 'succeeded',
      failure_message: input.failure,
      customer: input.customer.id,
      invoice: input.invoice,
      payment_method: input.paymentMethod,
      card: { brand: input.card.brand, last4: input.card.number.slice(-4) },
      description: input.description,
      created: now(),
      livemode: false,
    };
    this.state.charges[charge.id] = charge;
    this.emit(input.failure ? 'charge.failed' : 'charge.succeeded', charge);
  }

  /** Records an event (with a copy of the object as it is now) and queues its delivery. */
  private emit(type: string, object: unknown, previous?: Record<string, unknown>): void {
    const record: EventRecord = {
      event: {
        id: newId('evt', 24),
        object: 'event',
        api_version: API_VERSION,
        created: now(),
        type,
        data: {
          object: publicView(object),
          ...(previous ? { previous_attributes: structuredClone(previous) } : {}),
        },
        livemode: false,
        pending_webhooks: 1,
        request: { id: null, idempotency_key: null },
      },
      deliveries: [],
    };
    this.state.events[record.event.id] = record;
    this.webhooks.send(record);
  }
}

/** A copy without the sandbox's private fields, as the API and events show it. */
export function publicView<T>(object: T): T {
  const copy = structuredClone(object) as T & { sandbox?: unknown };
  delete copy.sandbox;
  return copy;
}

function declineMessage(card: TestCard, when: 'first' | 'renewal'): string | null {
  if (card.behaviour === 'succeed') return null;
  if (card.behaviour === 'fail-later') return when === 'renewal' ? DECLINE_MESSAGES.decline : null;
  return DECLINE_MESSAGES[card.behaviour];
}

/** Only the last four digits are kept, as with a real card; among test cards they're unique. */
function cardFor(pm: PaymentMethod): TestCard | undefined {
  return TEST_CARDS.find((c) => c.number.endsWith(pm.card.last4));
}

function periodEnd(sub: Subscription): number {
  return sub.items.data[0]?.current_period_end ?? now();
}

/** One calendar month later (Stripe bills on the same day of the month). */
export function addMonth(unixSeconds: number): number {
  const date = new Date(unixSeconds * 1000);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return Math.floor(date.getTime() / 1000);
}
