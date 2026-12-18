import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PAYMENT_HOLD_MINUTES,
  type OnlinePayments,
  type PaymentDto,
  type PaymentRedirectDto,
  type PaymentsAccountDto,
} from '@bookeasy/shared';
import type Stripe from 'stripe';
import type { Env } from '../config/env';
import { ManageLinks } from '../manage-links/manage-links.service';
import { NotificationQueue } from '../notifications/notification-queue';
import { PrismaService } from '../prisma/prisma.service';
import { STRIPE, type StripeClient } from './stripe.provider';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface PaymentFields {
  paymentMethod: PaymentDto['method'];
  paymentStatus: PaymentDto['status'];
  paidVia: PaymentDto['paidVia'];
  plannedPaidVia: PaymentDto['paidVia'];
  paidAt: Date | null;
  refundedAt: Date | null;
}

export function toPaymentDto(b: PaymentFields): PaymentDto {
  return {
    method: b.paymentMethod,
    status: b.paymentStatus,
    paidVia: b.paidVia,
    plannedVia: b.plannedPaidVia && b.plannedPaidVia !== 'CARD_ONLINE' ? b.plannedPaidVia : null,
    paidAt: b.paidAt?.toISOString() ?? null,
    refundedAt: b.refundedAt?.toISOString() ?? null,
  };
}

/**
 * Customers paying businesses by card when they book (Stripe Connect, or the payments sandbox).
 *
 * Each business has its own connected account; checkout is a "destination charge", so the money
 * is paid out to the business, not kept by BookEasy. A card booking holds its slot as
 * AWAITING_PAYMENT; the checkout.session.completed webhook confirms it, and an unpaid hold is
 * released when the checkout expires. Cancelling a booking paid online refunds it.
 */
@Injectable()
export class CustomerPayments {
  private readonly logger = new Logger(CustomerPayments.name);
  private readonly webOrigin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly links: ManageLinks,
    private readonly notifications: NotificationQueue,
    @Inject(STRIPE) private readonly stripe: StripeClient,
    config: ConfigService<Env, true>,
  ) {
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true });
  }

  // --- The business's payment account -------------------------------------------------------

  account(business: {
    stripeAccountId: string | null;
    stripeAccountReady: boolean;
  }): PaymentsAccountDto {
    return {
      available: this.stripe !== null,
      status: !business.stripeAccountId
        ? 'NONE'
        : business.stripeAccountReady
          ? 'ACTIVE'
          : 'PENDING',
    };
  }

  /** What customers are offered: nothing online unless the account can take payments. */
  effectiveMode(business: {
    onlinePayments: OnlinePayments;
    stripeAccountReady: boolean;
  }): OnlinePayments {
    return this.stripe && business.stripeAccountReady ? business.onlinePayments : 'OFF';
  }

  /** Creates the business's payment account (once) and returns the provider's onboarding page. */
  async connect(businessId: string, userId: string): Promise<PaymentRedirectDto> {
    const stripe = this.client();
    const business = await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } });
    let accountId = business.stripeAccountId;
    if (!accountId) {
      const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      const email = [business.email, owner.email].find((e) => e && EMAIL.test(e)) ?? undefined;
      const account = await stripe.accounts.create(
        {
          type: 'express',
          email,
          business_profile: { name: business.name },
          metadata: { businessId },
        },
        { idempotencyKey: `account-${businessId}` },
      );
      // Conditional, so two clicks at once keep one account.
      await this.prisma.business.updateMany({
        where: { id: businessId, stripeAccountId: null },
        data: { stripeAccountId: account.id },
      });
      accountId = (await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } }))
        .stripeAccountId!;
    }
    const settings = `${this.webOrigin}/dashboard/settings`;
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: 'account_onboarding',
      refresh_url: `${settings}?payments=retry`,
      return_url: `${settings}?payments=connected`,
    });
    return { url: link.url };
  }

  /** Re-reads the account (after onboarding, or on account.updated). */
  async refreshAccount(businessId: string): Promise<PaymentsAccountDto> {
    const business = await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } });
    if (this.stripe && business.stripeAccountId) {
      await this.syncAccount(await this.stripe.accounts.retrieve(business.stripeAccountId));
    }
    return this.account(
      await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } }),
    );
  }

  private async syncAccount(account: Stripe.Account): Promise<void> {
    const ready = account.charges_enabled === true;
    await this.prisma.business.updateMany({
      where: { stripeAccountId: account.id },
      // An account that can no longer take payments switches card payments off.
      data: ready
        ? { stripeAccountReady: true }
        : { stripeAccountReady: false, onlinePayments: 'OFF' },
    });
  }

  // --- Paying for a booking -----------------------------------------------------------------

  holdUntil(now = new Date()): Date {
    return new Date(now.getTime() + PAYMENT_HOLD_MINUTES * 60_000);
  }

  /** Opens checkout for a booking just held as AWAITING_PAYMENT; returns the payment page. */
  async startCheckout(bookingId: string): Promise<string> {
    const stripe = this.client();
    const booking = await this.prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        business: true,
        service: { select: { name: true } },
        staff: { select: { displayName: true } },
        customer: { select: { email: true } },
      },
    });
    if (!booking.business.stripeAccountId || !booking.holdExpiresAt) {
      throw new ServiceUnavailableException('This business can’t take card payments right now');
    }
    const token = this.links.tokenFor(booking.id);
    const manage = `${this.webOrigin}/booking/${token}`;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: booking.customer.email ?? undefined,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: booking.business.currency.toLowerCase(),
            unit_amount: booking.priceMinor,
            product_data: { name: `${booking.service.name} with ${booking.staff.displayName}` },
          },
        },
      ],
      payment_intent_data: {
        transfer_data: { destination: booking.business.stripeAccountId },
        metadata: { bookingId: booking.id, businessId: booking.businessId },
      },
      metadata: { bookingId: booking.id, businessId: booking.businessId },
      expires_at: Math.floor(booking.holdExpiresAt.getTime() / 1000),
      success_url: `${manage}?paid=1`,
      cancel_url: manage,
    });
    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { stripeCheckoutSessionId: session.id },
    });
    if (!session.url) throw new ServiceUnavailableException('The payment page is unavailable');
    return session.url;
  }

  /** The customer's way back to an unfinished payment (from their manage page). */
  async payUrl(booking: {
    id: string;
    status: string;
    stripeCheckoutSessionId: string | null;
  }): Promise<PaymentRedirectDto> {
    if (booking.status !== 'AWAITING_PAYMENT' || !booking.stripeCheckoutSessionId) {
      throw new ConflictException('This booking isn’t waiting for a payment');
    }
    const session = await this.client().checkout.sessions.retrieve(booking.stripeCheckoutSessionId);
    if (session.status === 'complete') {
      await this.completed(session);
      throw new ConflictException('This booking is already paid');
    }
    if (session.status !== 'open' || !session.url) {
      await this.release(booking.id, session.id);
      throw new ConflictException(
        'The time to pay ran out, so the booking was released. Please book again.',
      );
    }
    return { url: session.url };
  }

  /**
   * For the customer's manage page: if the payment went through but the webhook hasn't arrived
   * (or can't reach this machine), pick it up from the provider now.
   */
  async catchUp(booking: {
    status: string;
    stripeCheckoutSessionId: string | null;
  }): Promise<void> {
    if (!this.stripe || booking.status !== 'AWAITING_PAYMENT' || !booking.stripeCheckoutSessionId)
      return;
    try {
      const session = await this.stripe.checkout.sessions.retrieve(booking.stripeCheckoutSessionId);
      if (session.status === 'complete') await this.completed(session);
    } catch (error) {
      this.logger.warn({ err: error }, 'Could not check a checkout session');
    }
  }

  /** Webhook events about customer payments; returns false for events it doesn't handle. */
  async handleEvent(event: Stripe.Event): Promise<boolean> {
    switch (event.type) {
      case 'checkout.session.completed':
        if (event.data.object.mode !== 'payment') return false;
        await this.completed(event.data.object);
        return true;
      case 'checkout.session.expired':
        if (event.data.object.mode !== 'payment') return false;
        if (event.data.object.metadata?.bookingId) {
          await this.release(event.data.object.metadata.bookingId, event.data.object.id);
        }
        return true;
      case 'account.updated':
        await this.syncAccount(event.data.object);
        return true;
      default:
        return false;
    }
  }

  /** The payment went through: the booking is paid and confirmed (or, if it's gone, refunded). */
  private async completed(session: Stripe.Checkout.Session): Promise<void> {
    const bookingId = session.metadata?.bookingId;
    if (!bookingId || session.payment_status !== 'paid') return;
    const paymentIntent = session.payment_intent
      ? typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent.id
      : null;
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { business: { select: { autoConfirm: true } } },
    });
    if (!booking) return;

    const { count } = await this.prisma.booking.updateMany({
      where: { id: booking.id, status: 'AWAITING_PAYMENT' },
      data: {
        status: booking.business.autoConfirm ? 'CONFIRMED' : 'PENDING',
        paymentMethod: 'ONLINE',
        paymentStatus: 'PAID',
        paidVia: 'CARD_ONLINE',
        paidAt: new Date(),
        holdExpiresAt: null,
        stripeCheckoutSessionId: session.id,
        stripePaymentIntentId: paymentIntent,
      },
    });
    if (count > 0) {
      // Now the customer and the business hear about it, as with any new booking.
      this.notifications.bookingCreated(booking);
      return;
    }
    // Paid after the hold was released (or the booking was cancelled meanwhile): give it back.
    if (booking.status === 'CANCELLED' && booking.paymentStatus === 'UNPAID' && paymentIntent) {
      await this.prisma.booking.update({
        where: { id: booking.id },
        data: {
          paymentMethod: 'ONLINE',
          paymentStatus: 'PAID',
          paidVia: 'CARD_ONLINE',
          paidAt: new Date(),
          stripePaymentIntentId: paymentIntent,
        },
      });
      await this.refund(booking.id);
    }
  }

  /** Cancels an unpaid hold (its checkout expired, or it timed out). No emails: nothing was booked. */
  private async release(bookingId: string, sessionId: string | null): Promise<void> {
    await this.prisma.booking.updateMany({
      where: {
        id: bookingId,
        status: 'AWAITING_PAYMENT',
        ...(sessionId ? { stripeCheckoutSessionId: sessionId } : {}),
      },
      data: { status: 'CANCELLED', cancelledAt: new Date(), holdExpiresAt: null },
    });
  }

  /** Run by the sweeper: holds past their time whose expiry event never came. */
  async releaseExpiredHolds(now = new Date()): Promise<number> {
    const { count } = await this.prisma.booking.updateMany({
      where: { status: 'AWAITING_PAYMENT', holdExpiresAt: { lt: now } },
      data: { status: 'CANCELLED', cancelledAt: now, holdExpiresAt: null },
    });
    if (count) this.logger.log(`Released ${count} unpaid booking hold(s)`);
    return count;
  }

  /**
   * After a booking is cancelled: an unpaid checkout is closed, so it can't be paid any more;
   * a card payment is refunded. Failures are logged, not thrown: the cancellation stands, and
   * the dashboard still shows the booking as paid, so it can be refunded by hand.
   */
  async afterCancel(bookingId: string): Promise<void> {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking || !this.stripe) return;
    if (booking.paymentStatus === 'PAID' && booking.paidVia === 'CARD_ONLINE') {
      await this.refund(booking.id);
    } else if (booking.paymentStatus === 'UNPAID' && booking.stripeCheckoutSessionId) {
      await this.stripe.checkout.sessions
        .expire(booking.stripeCheckoutSessionId)
        .catch(() => undefined);
    }
  }

  /** Confirmed by the business without the card payment: the customer pays at the business. */
  async closeCheckout(sessionId: string | null): Promise<void> {
    if (this.stripe && sessionId) {
      await this.stripe.checkout.sessions.expire(sessionId).catch(() => undefined);
    }
  }

  /** Owner's "Refund" for a cancelled booking whose automatic refund failed. */
  async retryRefund(bookingId: string): Promise<void> {
    await this.refund(bookingId);
    const booking = await this.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    if (booking.paymentStatus !== 'REFUNDED') {
      throw new ServiceUnavailableException('The refund didn’t go through. Try again in a minute.');
    }
  }

  private async refund(bookingId: string): Promise<void> {
    const booking = await this.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    if (!booking.stripePaymentIntentId || booking.paymentStatus !== 'PAID') return;
    try {
      // reverse_transfer takes the money back from the business's account, where it went.
      await this.client().refunds.create(
        { payment_intent: booking.stripePaymentIntentId, reverse_transfer: true },
        { idempotencyKey: `refund-${booking.id}` },
      );
      await this.prisma.booking.update({
        where: { id: booking.id },
        data: { paymentStatus: 'REFUNDED', refundedAt: new Date() },
      });
    } catch (error) {
      this.logger.error({ err: error, bookingId }, 'Refund failed');
    }
  }

  private client(): Stripe {
    if (!this.stripe)
      throw new ServiceUnavailableException('Card payments are not set up on this server');
    return this.stripe;
  }
}
