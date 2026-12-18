import { ConflictException, Injectable } from '@nestjs/common';
import type { BookingSource } from '@bookeasy/shared';
import { OnlineBookingLimitReached, PlanLimits } from '../billing/plan-limits.service';
import { isOverlapViolation } from '../common/prisma-exception.filter';
import type { Prisma } from '../generated/prisma/client';
import { hashToken, ManageLinks, uuidv7 } from '../manage-links/manage-links.service';
import { PrismaService } from '../prisma/prisma.service';
import type { SlotContext } from './availability.service';
import type { Slot } from './slot-engine';

const MINUTE = 60_000;
export const SLOT_TAKEN = 'That time is no longer available. Please pick another.';

export const bookingInclude = {
  service: { select: { id: true, name: true, durationMinutes: true } },
  staff: { select: { id: true, displayName: true } },
  customer: { select: { id: true, name: true, email: true, phone: true } },
} as const;
export type BookingWithRelations = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

export interface NewBooking {
  context: SlotContext;
  /** A slot the slot engine just returned for this request. */
  slot: Slot;
  status: 'AWAITING_PAYMENT' | 'PENDING' | 'CONFIRMED';
  source: BookingSource;
  paymentMethod?: 'ONLINE' | 'AT_VISIT';
  /** Paying at the business: how the customer said they'll pay. */
  plannedPaidVia?: 'CASH' | 'CARD' | 'BANK_TRANSFER';
  /** For AWAITING_PAYMENT: when the slot is released if still unpaid. */
  holdExpiresAt?: Date;
  notes?: string;
  /** Finds or creates the customer inside the booking's transaction. */
  customer: (tx: Prisma.TransactionClient) => Promise<{ id: string }>;
}

/**
 * Writes bookings for the public page and the dashboard alike.
 *
 * Callers first check the slot with the slot engine, which gives friendly errors; but two
 * requests can pass that check at the same moment. The database's exclusion constraint settles
 * the race (ADR 0008): the second insert fails, and we try the next staff member who was free
 * in the slot, so "any staff" bookings only fail when everyone is taken.
 *
 * Customers' bookings also count towards the business's plan (PlanLimits), in the same
 * transaction, so a booking that fails doesn't use up the month's allowance.
 */
@Injectable()
export class BookingWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly links: ManageLinks,
    private readonly limits: PlanLimits,
  ) {}

  async insert(input: NewBooking): Promise<{ booking: BookingWithRelations; manageToken: string }> {
    const { context, slot } = input;
    const { business, service } = context;
    const startAt = new Date(slot.start);
    const endAt = new Date(startAt.getTime() + service.durationMinutes * MINUTE);
    const blockedUntil = new Date(endAt.getTime() + service.bufferAfterMinutes * MINUTE);
    // The id is chosen here because the manage link is derived from it.
    const id = uuidv7();
    const manageToken = this.links.tokenFor(id);

    for (const staffId of await this.leastBusyFirst(slot.staffIds, context)) {
      try {
        const booking = await this.prisma.$transaction(async (tx) => {
          // Customers' bookings count towards the plan; the business's own never do.
          if (input.source !== 'DASHBOARD') await this.limits.countOnlineBooking(tx, business);
          const customer = await input.customer(tx);
          return tx.booking.create({
            data: {
              id,
              businessId: business.id,
              staffId,
              serviceId: service.id,
              customerId: customer.id,
              startAt,
              endAt,
              blockedUntil,
              status: input.status,
              source: input.source,
              paymentMethod: input.paymentMethod ?? 'AT_VISIT',
              plannedPaidVia: input.plannedPaidVia ?? null,
              holdExpiresAt: input.holdExpiresAt ?? null,
              priceMinor: service.priceMinor,
              manageTokenHash: hashToken(manageToken),
              notes: input.notes ?? null,
            },
            include: bookingInclude,
          });
        });
        return { booking, manageToken };
      } catch (error) {
        // Someone took this staff member's slot a moment ago; try the next free person.
        if (isOverlapViolation(error)) continue;
        if (error instanceof OnlineBookingLimitReached) {
          throw await this.limits.refuseOnlineBooking(business);
        }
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
