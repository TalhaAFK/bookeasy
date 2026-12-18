import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { canCancelOnline, type ManagedBookingDto, type PaymentRedirectDto } from '@bookeasy/shared';
import { CustomerPayments, toPaymentDto } from '../billing/customer-payments.service';
import { hashToken } from '../manage-links/manage-links.service';
import { NotificationQueue } from '../notifications/notification-queue';
import { PrismaService } from '../prisma/prisma.service';

const NOT_FOUND = 'This link is not valid. Please use the link from your latest email.';

const include = {
  business: {
    select: { name: true, slug: true, phone: true, address: true, timezone: true, currency: true },
  },
  service: { select: { name: true, durationMinutes: true } },
  staff: { select: { displayName: true } },
  customer: { select: { name: true } },
} as const;

/** The customer's side of a booking, reached through the secret link in their emails. */
@Injectable()
export class ManageBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationQueue,
    private readonly payments: CustomerPayments,
  ) {}

  async get(token: string): Promise<ManagedBookingDto> {
    const booking = await this.find(token);
    if (booking.status === 'AWAITING_PAYMENT') {
      // Back from paying: confirm it now if the provider's webhook hasn't arrived yet.
      await this.payments.catchUp(booking);
      return toDto(await this.find(token));
    }
    return toDto(booking);
  }

  /** The payment page for a booking whose card payment isn't finished. */
  async pay(token: string): Promise<PaymentRedirectDto> {
    return this.payments.payUrl(await this.find(token));
  }

  async cancel(token: string): Promise<ManagedBookingDto> {
    const booking = await this.find(token);
    if (booking.status === 'CANCELLED') return toDto(booking); // a second click: already done
    if (!canCancelOnline({ status: booking.status, start: booking.startAt })) {
      throw new ConflictException(
        'This appointment can no longer be cancelled online. Please contact the business.',
      );
    }
    // Conditional on the status we checked, so it can't race with the business changing it.
    const { count } = await this.prisma.booking.updateMany({
      where: { id: booking.id, status: booking.status },
      data: { status: 'CANCELLED', cancelledAt: new Date(), holdExpiresAt: null },
    });
    if (count === 0) {
      throw new ConflictException('This booking was just changed. Refresh to see it.');
    }
    // Refund a card payment (or close an unfinished checkout) before the email says so.
    await this.payments.afterCancel(booking.id);
    // An unpaid hold was never confirmed, so there's nobody to tell.
    if (booking.status !== 'AWAITING_PAYMENT') {
      this.notifications.bookingCancelled(booking.id, 'customer');
    }
    return this.get(token);
  }

  private async find(token: string) {
    // Tokens are 43 base64url characters; anything else can't match, so skip the query.
    if (!/^[\w-]{20,100}$/.test(token)) throw new NotFoundException(NOT_FOUND);
    const booking = await this.prisma.booking.findUnique({
      where: { manageTokenHash: hashToken(token) },
      include,
    });
    if (!booking) throw new NotFoundException(NOT_FOUND);
    return booking;
  }
}

type Found = Awaited<ReturnType<ManageBookingService['find']>>;

function toDto(b: Found): ManagedBookingDto {
  return {
    status: b.status,
    start: b.startAt.toISOString(),
    end: b.endAt.toISOString(),
    timezone: b.business.timezone,
    business: {
      name: b.business.name,
      slug: b.business.slug,
      phone: b.business.phone,
      address: b.business.address,
    },
    service: {
      name: b.service.name,
      durationMinutes: b.service.durationMinutes,
      priceMinor: b.priceMinor,
      currency: b.business.currency,
    },
    staff: b.staff,
    customer: b.customer,
    canCancel: canCancelOnline({ status: b.status, start: b.startAt }),
    payment: toPaymentDto(b),
    canPay: b.status === 'AWAITING_PAYMENT' && b.stripeCheckoutSessionId !== null,
    holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
  };
}
