import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BillingDto, BillingRedirectDto, SubscriptionStatus } from '@bookeasy/shared';
import type Stripe from 'stripe';
import type { Env } from '../config/env';
import { NotificationQueue } from '../notifications/notification-queue';
import { PrismaService } from '../prisma/prisma.service';
import { CustomerPayments } from './customer-payments.service';
import { PlanLimits } from './plan-limits.service';
import { STRIPE, type StripeClient } from './stripe.provider';

/** Stripe keeps a business on its paid plan in these states (past_due: retrying the card). */
const PAID: readonly string[] = ['active', 'trialing', 'past_due'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PRICE_TTL_MS = 10 * 60_000;

/**
 * Upgrades, the billing portal, and keeping our copy of each subscription in step with Stripe.
 *
 * Stripe owns the truth. Webhooks tell us something changed; we then re-read the subscription
 * from Stripe and copy it (instead of applying the event's payload), so events that arrive late,
 * twice or out of order can't leave a business on the wrong plan.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly webOrigin: string;
  private readonly priceId: string | undefined;
  private readonly webhookSecret: string | undefined;
  private readonly sandboxUrl: string | null;
  private priceCache: { at: number; value: BillingDto['proPrice'] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: PlanLimits,
    private readonly notifications: NotificationQueue,
    private readonly payments: CustomerPayments,
    @Inject(STRIPE) private readonly stripe: StripeClient,
    config: ConfigService<Env, true>,
  ) {
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true });
    this.priceId = config.get('STRIPE_PRICE_PRO', { infer: true });
    this.webhookSecret = config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
    this.sandboxUrl = config.get('STRIPE_API_URL', { infer: true }) ?? null;
  }

  async get(businessId: string): Promise<BillingDto> {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      include: { subscription: true },
    });
    const [onlineBookings, activeStaff, proPrice] = await Promise.all([
      this.limits.onlineBookings(businessId, business.timezone),
      this.prisma.staffMember.count({ where: { businessId, isActive: true } }),
      this.proPrice(),
    ]);
    const sub = business.subscription;
    return {
      plan: business.plan,
      enabled: this.stripe !== null,
      sandbox: this.stripe !== null && this.sandboxUrl !== null,
      sandboxUrl: this.stripe ? this.sandboxUrl : null,
      limits: this.limits.limits(business.plan),
      usage: { period: this.limits.period(business.timezone), onlineBookings, activeStaff },
      subscription: sub?.status
        ? {
            status: sub.status as SubscriptionStatus,
            currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
          }
        : null,
      proPrice,
    };
  }

  /** Starts Stripe Checkout for Pro. The plan changes when Stripe confirms the payment. */
  async checkout(businessId: string, userId: string): Promise<BillingRedirectDto> {
    const stripe = this.client();
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      include: { subscription: true },
    });
    if (business.plan === 'PRO') {
      throw new ConflictException('This business is already on Pro. Use "Manage billing" instead.');
    }
    const customerId =
      business.subscription?.stripeCustomerId ??
      (await this.createCustomer(stripe, business, userId));
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: businessId,
      line_items: [{ price: this.priceId!, quantity: 1 }],
      success_url: `${this.webOrigin}/dashboard/billing?checkout=success`,
      cancel_url: `${this.webOrigin}/dashboard/billing?checkout=cancelled`,
      metadata: { businessId },
      subscription_data: { metadata: { businessId } },
    });
    if (!session.url) throw new ServiceUnavailableException('The payment page is unavailable');
    return { url: session.url };
  }

  /** Stripe's billing portal: change card, see invoices, cancel. */
  async portal(businessId: string): Promise<BillingRedirectDto> {
    const stripe = this.client();
    const sub = await this.prisma.subscription.findUnique({ where: { businessId } });
    if (!sub) throw new ConflictException('This business has no billing account yet');
    const session = await stripe.billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: `${this.webOrigin}/dashboard/billing`,
    });
    return { url: session.url };
  }

  /**
   * Re-reads the business's latest subscription from Stripe. The billing page calls it after
   * checkout, so the upgrade shows even if the webhook is slow (or can't reach a laptop).
   */
  async refresh(businessId: string): Promise<BillingDto> {
    const sub = await this.prisma.subscription.findUnique({ where: { businessId } });
    if (this.stripe && sub) {
      const { data } = await this.stripe.subscriptions.list({
        customer: sub.stripeCustomerId,
        status: 'all',
        limit: 1,
      });
      if (data[0]) await this.sync(data[0], businessId);
    }
    return this.get(businessId);
  }

  /** Verifies and handles one webhook call. Throwing makes Stripe retry it later. */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined): Promise<void> {
    const stripe = this.client();
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(rawBody ?? '', signature ?? '', this.webhookSecret!);
    } catch {
      throw new BadRequestException('Invalid webhook signature');
    }
    if (await this.prisma.stripeEvent.findUnique({ where: { id: event.id } })) return;

    // Customers paying businesses (checkouts in "payment" mode, connected accounts).
    if (await this.payments.handleEvent(event)) {
      await this.recordEvent(event);
      return;
    }

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        if (session.mode === 'subscription' && session.subscription) {
          const sub = await stripe.subscriptions.retrieve(idOf(session.subscription));
          await this.sync(sub, session.client_reference_id ?? undefined);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await this.sync(await stripe.subscriptions.retrieve(event.data.object.id));
        break;
      case 'invoice.payment_failed': {
        const invoice = event.data.object;
        const row = invoice.customer
          ? await this.prisma.subscription.findUnique({
              where: { stripeCustomerId: idOf(invoice.customer) },
            })
          : null;
        if (row)
          this.notifications.billing(row.businessId, 'payment-failed', invoice.id ?? event.id);
        break;
      }
      default:
        break; // not one we use
    }

    await this.recordEvent(event);
  }

  private async recordEvent(event: Stripe.Event): Promise<void> {
    await this.prisma.stripeEvent
      .create({ data: { id: event.id, type: event.type } })
      .catch(() => undefined); // a parallel delivery of the same event got there first
  }

  /** Copies one Stripe subscription onto its business, and sets the plan from it. */
  private async sync(sub: Stripe.Subscription, businessIdHint?: string): Promise<void> {
    const customerId = idOf(sub.customer);
    const row = await this.prisma.subscription.findUnique({
      where: { stripeCustomerId: customerId },
    });
    const businessId = sub.metadata.businessId ?? businessIdHint ?? row?.businessId;
    if (!businessId) {
      this.logger.warn(`Subscription ${sub.id} has no business; ignored`);
      return;
    }
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: { subscription: true },
    });
    if (!business) return; // the business was deleted

    // An old subscription ending must not undo a newer one (cancel, then subscribe again).
    const current = business.subscription;
    if (
      current?.stripeSubscriptionId &&
      current.stripeSubscriptionId !== sub.id &&
      PAID.includes(current.status ?? '') &&
      !PAID.includes(sub.status)
    ) {
      return;
    }

    const item = sub.items.data[0];
    const paid = PAID.includes(sub.status);
    const plan = paid ? 'PRO' : 'FREE';
    const data = {
      stripeCustomerId: customerId,
      stripeSubscriptionId: sub.id,
      status: sub.status,
      priceId: item?.price.id ?? null,
      currentPeriodEnd: item ? new Date(item.current_period_end * 1000) : null,
      cancelAtPeriodEnd: sub.cancel_at_period_end,
    };
    await this.prisma.$transaction([
      this.prisma.subscription.upsert({
        where: { businessId },
        create: { businessId, ...data },
        update: data,
      }),
      this.prisma.business.update({ where: { id: businessId }, data: { plan } }),
    ]);
    if (business.plan !== plan) {
      this.logger.log(`Business ${businessId} is now on ${plan} (subscription ${sub.status})`);
      this.notifications.billing(businessId, plan === 'PRO' ? 'pro-started' : 'pro-ended', sub.id);
    }
  }

  private async createCustomer(
    stripe: Stripe,
    business: { id: string; name: string; email: string | null },
    userId: string,
  ): Promise<string> {
    const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const email = [business.email, owner.email].find((e) => e && EMAIL.test(e)) ?? undefined;
    // The idempotency key makes a double-clicked "Upgrade" create one customer, not two.
    const customer = await stripe.customers.create(
      { name: business.name, email, metadata: { businessId: business.id } },
      { idempotencyKey: `customer-${business.id}` },
    );
    const row = await this.prisma.subscription.upsert({
      where: { businessId: business.id },
      create: { businessId: business.id, stripeCustomerId: customer.id },
      update: {},
    });
    return row.stripeCustomerId;
  }

  /** The Pro price as Stripe has it, cached for a few minutes; null if Stripe can't say. */
  private async proPrice(): Promise<BillingDto['proPrice']> {
    if (!this.stripe || !this.priceId) return null;
    if (this.priceCache && Date.now() - this.priceCache.at < PRICE_TTL_MS) {
      return this.priceCache.value;
    }
    try {
      const price = await this.stripe.prices.retrieve(this.priceId);
      const value =
        price.unit_amount !== null && price.recurring
          ? {
              amountMinor: price.unit_amount,
              currency: price.currency.toUpperCase(),
              interval: price.recurring.interval,
            }
          : null;
      this.priceCache = { at: Date.now(), value };
      return value;
    } catch (error) {
      this.logger.warn({ err: error }, 'Could not read the Pro price from Stripe');
      return null;
    }
  }

  private client(): Stripe {
    if (!this.stripe) {
      throw new ServiceUnavailableException('Billing is not set up on this server');
    }
    return this.stripe;
  }
}

function idOf(value: string | { id: string }): string {
  return typeof value === 'string' ? value : value.id;
}
