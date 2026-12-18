import { ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { BookingConfirmationDto, createBookingSchema } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import type { Parsed } from '../common/zod';
import { CustomerPayments, toPaymentDto } from '../billing/customer-payments.service';
import { NotificationQueue } from '../notifications/notification-queue';
import { PrismaService } from '../prisma/prisma.service';
import { AvailabilityService } from '../slots/availability.service';
import { BookingWriter, SLOT_TAKEN } from '../slots/booking-writer.service';

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: CustomerPayments,
    private readonly availability: AvailabilityService,
    private readonly writer: BookingWriter,
    private readonly notifications: NotificationQueue,
  ) {}

  /**
   * Books a slot from the public page. The slot engine re-checks the request (so a client can't
   * book outside working hours or off the grid); the database settles races (BookingWriter).
   */
  async create(
    slug: string,
    input: Parsed<typeof createBookingSchema>,
  ): Promise<BookingConfirmationDto> {
    const business = await this.availability.findBusiness(slug);
    const startAt = new Date(input.start);
    const date = DateTime.fromJSDate(startAt, { zone: business.timezone }).toISODate()!;
    const context = await this.availability.loadContext(
      business,
      input.serviceId,
      input.staffId,
      date,
    );

    const slot = this.availability
      .slots(context, date)
      .find((s) => s.start === startAt.toISOString());
    if (!slot) throw new ConflictException(SLOT_TAKEN);

    // Card payment if the business requires it, or offers it and the customer chose it.
    const mode = this.payments.effectiveMode(business);
    const online = mode === 'REQUIRED' || (mode === 'OPTIONAL' && input.paymentMethod === 'ONLINE');
    const status = online ? 'AWAITING_PAYMENT' : business.autoConfirm ? 'CONFIRMED' : 'PENDING';
    const { booking, manageToken } = await this.writer.insert({
      context,
      slot,
      status,
      source: 'WEB',
      notes: input.notes,
      paymentMethod: online ? 'ONLINE' : 'AT_VISIT',
      plannedPaidVia: online ? undefined : input.plannedPaidVia,
      holdExpiresAt: online ? this.payments.holdUntil() : undefined,
      customer: (tx) =>
        tx.customer.upsert({
          where: { businessId_email: { businessId: business.id, email: input.customer.email } },
          create: {
            businessId: business.id,
            name: input.customer.name,
            email: input.customer.email,
            phone: input.customer.phone ?? null,
          },
          update: {
            name: input.customer.name,
            ...(input.customer.phone ? { phone: input.customer.phone } : {}),
          },
        }),
    });
    let checkoutUrl: string | null = null;
    if (online) {
      // Emails wait for the payment; the slot is held meanwhile.
      try {
        checkoutUrl = await this.payments.startCheckout(booking.id);
      } catch (error) {
        this.logger.error({ err: error }, 'Could not start checkout; releasing the booking');
        await this.prisma.booking.update({
          where: { id: booking.id },
          data: { status: 'CANCELLED', cancelledAt: new Date(), holdExpiresAt: null },
        });
        throw new ServiceUnavailableException(
          'Card payment is unavailable right now. Please try again, or choose to pay at the business.',
        );
      }
    } else {
      this.notifications.bookingCreated(booking);
    }

    return {
      id: booking.id,
      status,
      start: booking.startAt.toISOString(),
      end: booking.endAt.toISOString(),
      timezone: business.timezone,
      service: {
        name: booking.service.name,
        durationMinutes: booking.service.durationMinutes,
        priceMinor: booking.priceMinor,
        currency: business.currency,
      },
      staff: { displayName: booking.staff.displayName },
      customer: { name: input.customer.name, email: input.customer.email },
      manageToken,
      payment: toPaymentDto(booking),
      checkoutUrl,
    };
  }
}
