import { createHash, randomBytes } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import type { BookingConfirmationDto, createBookingSchema } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import { isOverlapViolation } from '../common/prisma-exception.filter';
import type { Parsed } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { AvailabilityService, type SlotContext } from './availability.service';

const MINUTE = 60_000;
const SLOT_TAKEN = 'That time is no longer available. Please pick another.';

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
  ) {}

  /**
   * Books a slot from the public page. The slot engine re-checks the request (so a client can't
   * book outside working hours or off the grid); the database's exclusion constraint then
   * settles races between requests that passed that check at the same moment.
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

    const candidates = await this.leastBusyFirst(slot.staffIds, context);
    const { service } = context;
    const endAt = new Date(startAt.getTime() + service.durationMinutes * MINUTE);
    const blockedUntil = new Date(endAt.getTime() + service.bufferAfterMinutes * MINUTE);
    const manageToken = randomBytes(32).toString('base64url');
    const status = business.autoConfirm ? 'CONFIRMED' : 'PENDING';

    for (const staffId of candidates) {
      try {
        const booking = await this.prisma.$transaction(async (tx) => {
          const customer = await tx.customer.upsert({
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
          });
          return tx.booking.create({
            data: {
              businessId: business.id,
              staffId,
              serviceId: service.id,
              customerId: customer.id,
              startAt,
              endAt,
              blockedUntil,
              status,
              manageTokenHash: hashToken(manageToken),
              notes: input.notes ?? null,
            },
            include: { staff: { select: { displayName: true } } },
          });
        });

        return {
          id: booking.id,
          status,
          start: booking.startAt.toISOString(),
          end: booking.endAt.toISOString(),
          timezone: business.timezone,
          service: {
            name: service.name,
            durationMinutes: service.durationMinutes,
            priceMinor: service.priceMinor,
            currency: business.currency,
          },
          staff: { displayName: booking.staff.displayName },
          customer: { name: input.customer.name, email: input.customer.email },
          manageToken,
        };
      } catch (error) {
        // Someone took this staff member's slot a moment ago; try the next free person.
        if (isOverlapViolation(error)) continue;
        throw error;
      }
    }
    throw new ConflictException(SLOT_TAKEN);
  }

  /** "Any staff": spread work by preferring whoever has the fewest bookings that day. */
  private async leastBusyFirst(staffIds: string[], context: SlotContext): Promise<string[]> {
    if (staffIds.length < 2) return staffIds;
    const counts = await this.prisma.booking.groupBy({
      by: ['staffId'],
      where: {
        staffId: { in: staffIds },
        status: { not: 'CANCELLED' },
        startAt: { gte: context.day.start, lt: context.day.end },
      },
      _count: { _all: true },
    });
    const load = new Map(counts.map((c) => [c.staffId, c._count._all]));
    return [...staffIds].sort(
      (a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0) || a.localeCompare(b),
    );
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
