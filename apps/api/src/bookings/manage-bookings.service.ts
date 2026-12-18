import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  allowedTransitions,
  canReschedule,
  type AvailabilityDto,
  type BookingDto,
  type bookingListQuerySchema,
  type dashboardAvailabilityQuerySchema,
  type manualBookingSchema,
  type recordPaymentSchema,
  type rescheduleBookingSchema,
  type updateBookingStatusSchema,
} from '@bookeasy/shared';
import { ConfigService } from '@nestjs/config';
import { DateTime } from 'luxon';
import { CustomerPayments, toPaymentDto } from '../billing/customer-payments.service';
import type { Env } from '../config/env';
import type { BusinessContext } from '../businesses/business-access.guard';
import { isOverlapViolation } from '../common/prisma-exception.filter';
import type { Parsed } from '../common/zod';
import type { Prisma } from '../generated/prisma/client';
import { NotificationQueue } from '../notifications/notification-queue';
import { PrismaService } from '../prisma/prisma.service';
import { AvailabilityService } from '../slots/availability.service';
import {
  bookingInclude,
  BookingWriter,
  SLOT_TAKEN,
  type BookingWithRelations,
} from '../slots/booking-writer.service';

const MINUTE = 60_000;
const CHANGED_MEANWHILE = 'This booking was just changed by someone else. Refresh and try again.';

/**
 * The dashboard's view of bookings. Owners see and manage every booking; staff see and manage
 * only their own (they're scoped to their staff profile in every method).
 */
@Injectable()
export class ManageBookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly writer: BookingWriter,
    private readonly notifications: NotificationQueue,
    private readonly config: ConfigService<Env, true>,
    private readonly payments: CustomerPayments,
  ) {}

  async list(
    ctx: BusinessContext,
    query: Parsed<typeof bookingListQuerySchema>,
  ): Promise<BookingDto[]> {
    const staffId = this.visibleStaff(ctx, query.staffId);
    const bookings = await this.prisma.booking.findMany({
      where: {
        businessId: ctx.businessId,
        ...(staffId ? { staffId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
        startAt: {
          ...(query.from ? { gte: new Date(query.from) } : {}),
          ...(query.to ? { lt: new Date(query.to) } : {}),
        },
      },
      include: bookingInclude,
      orderBy: [{ startAt: query.order }, { id: 'asc' }],
      take: query.limit,
    });
    return bookings.map(toBookingDto);
  }

  async get(ctx: BusinessContext, bookingId: string): Promise<BookingDto> {
    return toBookingDto(await this.findVisible(ctx, bookingId));
  }

  /** Times the dashboard can book: no minimum notice, optionally ignoring one booking. */
  async availableTimes(
    ctx: BusinessContext,
    query: Parsed<typeof dashboardAvailabilityQuerySchema>,
  ): Promise<AvailabilityDto> {
    const business = await this.availability.findBusinessById(ctx.businessId);
    const staffId = this.visibleStaff(ctx, query.staffId);
    if (query.excludeBookingId) await this.findVisible(ctx, query.excludeBookingId);
    const context = await this.availability.loadContext(
      business,
      query.serviceId,
      staffId,
      query.date,
      { excludeBookingId: query.excludeBookingId },
    );
    return {
      date: query.date,
      timezone: business.timezone,
      slots: this.availability.slots(context, query.date, { staffView: true }),
    };
  }

  /**
   * A booking taken by phone or for a walk-in. Same rules as the public page (working hours,
   * breaks, time off, no overlaps), minus the minimum notice; always confirmed.
   */
  async createManual(
    ctx: BusinessContext,
    input: Parsed<typeof manualBookingSchema>,
  ): Promise<BookingDto> {
    const business = await this.availability.findBusinessById(ctx.businessId);
    const staffId = this.visibleStaff(ctx, input.staffId);
    const startAt = new Date(input.start);
    const date = localDate(startAt, business.timezone);
    const context = await this.availability.loadContext(business, input.serviceId, staffId, date);
    const slot = this.availability
      .slots(context, date, { staffView: true })
      .find((s) => s.start === startAt.toISOString());
    if (!slot) throw new ConflictException(SLOT_TAKEN);

    const { name, email, phone } = input.customer;
    const { booking } = await this.writer.insert({
      context,
      slot,
      status: 'CONFIRMED',
      source: 'DASHBOARD',
      notes: input.notes,
      customer: (tx) => findOrCreateCustomer(tx, ctx.businessId, { name, email, phone }),
    });
    this.notifications.bookingCreated(booking);
    return toBookingDto(booking);
  }

  async setStatus(
    ctx: BusinessContext,
    bookingId: string,
    input: Parsed<typeof updateBookingStatusSchema>,
  ): Promise<BookingDto> {
    const booking = await this.findVisible(ctx, bookingId);
    const next = input.status;
    if (!allowedTransitions({ status: booking.status, start: booking.startAt }).includes(next)) {
      throw new ConflictException(transitionError(booking.status, next));
    }

    // Conditional on the status we checked, so two people clicking at once can't both win.
    const { count } = await this.prisma.booking.updateMany({
      where: { id: booking.id, status: booking.status },
      data: {
        status: next,
        ...(next === 'CANCELLED' ? { cancelledAt: new Date() } : {}),
        // Confirmed without the card payment: the customer pays at the business instead.
        ...(booking.status === 'AWAITING_PAYMENT'
          ? { holdExpiresAt: null, paymentMethod: 'AT_VISIT' as const }
          : {}),
      },
    });
    if (count === 0) throw new ConflictException(CHANGED_MEANWHILE);
    const wasHold = booking.status === 'AWAITING_PAYMENT';
    if (next === 'CANCELLED') {
      await this.payments.afterCancel(booking.id); // refunds a card payment
      if (!wasHold) this.notifications.bookingCancelled(booking.id, 'business');
    }
    if (next === 'CONFIRMED' && wasHold) {
      await this.payments.closeCheckout(booking.stripeCheckoutSessionId);
      this.notifications.bookingCreated(booking);
    } else if (next === 'CONFIRMED' && booking.status === 'PENDING') {
      this.notifications.bookingConfirmed(booking.id);
    }
    return this.get(ctx, booking.id);
  }

  /**
   * Staff record that the customer paid at the business (or undo a mistake). Card payments made
   * online are recorded by the payment provider and can't be changed here.
   */
  async recordPayment(
    ctx: BusinessContext,
    bookingId: string,
    input: Parsed<typeof recordPaymentSchema>,
  ): Promise<BookingDto> {
    const booking = await this.findVisible(ctx, bookingId);
    if (booking.paidVia === 'CARD_ONLINE') {
      throw new ConflictException(
        'This booking was paid online by card, so it can’t be changed here',
      );
    }
    if (booking.status === 'CANCELLED' || booking.status === 'AWAITING_PAYMENT') {
      throw new ConflictException('Only active bookings can be marked as paid');
    }
    const { count } = await this.prisma.booking.updateMany({
      where: { id: booking.id, paymentStatus: booking.paymentStatus, paidVia: booking.paidVia },
      data:
        input.status === 'PAID'
          ? { paymentStatus: 'PAID', paidVia: input.paidVia, paidAt: booking.paidAt ?? new Date() }
          : { paymentStatus: 'UNPAID', paidVia: null, paidAt: null },
    });
    if (count === 0) throw new ConflictException(CHANGED_MEANWHILE);
    return this.get(ctx, booking.id);
  }

  async refund(ctx: BusinessContext, bookingId: string): Promise<BookingDto> {
    const booking = await this.findVisible(ctx, bookingId);
    if (
      booking.status !== 'CANCELLED' ||
      booking.paymentStatus !== 'PAID' ||
      booking.paidVia !== 'CARD_ONLINE'
    ) {
      throw new ConflictException('Only cancelled bookings paid online can be refunded');
    }
    await this.payments.retryRefund(booking.id);
    return this.get(ctx, booking.id);
  }

  /**
   * Moves a booking to another free time (and optionally another staff member). Its current
   * time counts as free, so it can shift by less than its own length.
   */
  async reschedule(
    ctx: BusinessContext,
    bookingId: string,
    input: Parsed<typeof rescheduleBookingSchema>,
  ): Promise<BookingDto> {
    const booking = await this.findVisible(ctx, bookingId);
    if (!canReschedule({ status: booking.status, start: booking.startAt })) {
      throw new ConflictException('Only upcoming bookings can be rescheduled');
    }
    const staffId = this.visibleStaff(ctx, input.staffId ?? booking.staffId)!;
    const business = await this.availability.findBusinessById(ctx.businessId);
    const startAt = new Date(input.start);
    const date = localDate(startAt, business.timezone);
    const context = await this.availability.loadContext(
      business,
      booking.serviceId,
      staffId,
      date,
      { excludeBookingId: booking.id },
    );
    const slot = this.availability
      .slots(context, date, { staffView: true })
      .find((s) => s.start === startAt.toISOString());
    if (!slot) throw new ConflictException(SLOT_TAKEN);

    const { service } = context;
    const endAt = new Date(startAt.getTime() + service.durationMinutes * MINUTE);
    // Moved inside the reminder window: the "moved" email does the reminding.
    const leadMs = this.config.get('REMINDER_LEAD_MINUTES', { infer: true }) * MINUTE;
    const reminderSentAt = startAt.getTime() - leadMs <= Date.now() ? new Date() : null;
    try {
      const { count } = await this.prisma.booking.updateMany({
        where: { id: booking.id, status: booking.status, startAt: booking.startAt },
        data: {
          staffId,
          startAt,
          endAt,
          blockedUntil: new Date(endAt.getTime() + service.bufferAfterMinutes * MINUTE),
          reminderSentAt,
        },
      });
      if (count === 0) throw new ConflictException(CHANGED_MEANWHILE);
    } catch (error) {
      // Another booking took the new time between our check and the update (ADR 0008).
      if (isOverlapViolation(error)) throw new ConflictException(SLOT_TAKEN);
      throw error;
    }
    if (startAt.getTime() !== booking.startAt.getTime() || staffId !== booking.staffId) {
      this.notifications.bookingRescheduled({ id: booking.id, startAt });
    }
    return this.get(ctx, booking.id);
  }

  /**
   * Which staff member's bookings the caller may work with. Owners: the requested one (or
   * everyone). Staff: always themselves; asking for someone else is refused.
   */
  private visibleStaff(ctx: BusinessContext, requested: string | undefined): string | undefined {
    if (ctx.role === 'OWNER') return requested;
    if (requested && requested !== ctx.staffId) {
      throw new ForbiddenException('You can only work with your own bookings');
    }
    return ctx.staffId ?? undefined;
  }

  /** A booking in this business that the caller may see; anything else is "not found". */
  private async findVisible(
    ctx: BusinessContext,
    bookingId: string,
  ): Promise<BookingWithRelations> {
    // The access guard only admits staff who have an active staff profile.
    if (ctx.role !== 'OWNER' && !ctx.staffId) throw new NotFoundException('Booking not found');
    const booking = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        businessId: ctx.businessId,
        ...(ctx.role === 'OWNER' ? {} : { staffId: ctx.staffId! }),
      },
      include: bookingInclude,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }
}

/**
 * Customers are matched by email when there is one, otherwise by phone, so a regular who
 * phones in doesn't become a new customer every time.
 */
async function findOrCreateCustomer(
  tx: Prisma.TransactionClient,
  businessId: string,
  customer: { name: string; email?: string; phone?: string },
): Promise<{ id: string }> {
  const { name, email, phone } = customer;
  if (email) {
    return tx.customer.upsert({
      where: { businessId_email: { businessId, email } },
      create: { businessId, name, email, phone: phone ?? null },
      update: { name, ...(phone ? { phone } : {}) },
    });
  }
  const existing = await tx.customer.findFirst({
    where: { businessId, phone },
    orderBy: { createdAt: 'asc' },
  });
  if (existing) return tx.customer.update({ where: { id: existing.id }, data: { name } });
  return tx.customer.create({ data: { businessId, name, phone: phone ?? null } });
}

function transitionError(from: string, to: string): string {
  if (from === 'CANCELLED') return 'This booking is cancelled and can’t be changed';
  if (to === 'COMPLETED' || to === 'NO_SHOW') {
    return 'You can record the outcome once the appointment has started';
  }
  return `A ${from.toLowerCase().replace('_', '-')} booking can’t be marked ${to.toLowerCase().replace('_', '-')}`;
}

function localDate(instant: Date, timezone: string): string {
  return DateTime.fromJSDate(instant, { zone: timezone }).toISODate()!;
}

export function toBookingDto(b: BookingWithRelations): BookingDto {
  return {
    id: b.id,
    status: b.status,
    source: b.source,
    start: b.startAt.toISOString(),
    end: b.endAt.toISOString(),
    priceMinor: b.priceMinor,
    notes: b.notes,
    createdAt: b.createdAt.toISOString(),
    cancelledAt: b.cancelledAt?.toISOString() ?? null,
    service: b.service,
    staff: b.staff,
    customer: b.customer,
    payment: toPaymentDto(b),
  };
}
