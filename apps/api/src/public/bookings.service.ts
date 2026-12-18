import { ConflictException, Injectable } from '@nestjs/common';
import type { BookingConfirmationDto, createBookingSchema } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import type { Parsed } from '../common/zod';
import { NotificationQueue } from '../notifications/notification-queue';
import { AvailabilityService } from '../slots/availability.service';
import { BookingWriter, SLOT_TAKEN } from '../slots/booking-writer.service';

@Injectable()
export class BookingsService {
  constructor(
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

    const status = business.autoConfirm ? 'CONFIRMED' : 'PENDING';
    const { booking, manageToken } = await this.writer.insert({
      context,
      slot,
      status,
      source: 'WEB',
      notes: input.notes,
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
    this.notifications.bookingCreated(booking);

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
    };
  }
}
