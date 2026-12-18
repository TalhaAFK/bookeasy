import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PLAN_LIMITS, type Plan } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import type { Env } from '../config/env';
import type { Prisma } from '../generated/prisma/client';
import { NotificationQueue } from '../notifications/notification-queue';
import { PrismaService } from '../prisma/prisma.service';

export interface Limits {
  maxStaff: number | null;
  maxOnlineBookingsPerMonth: number | null;
}

interface PlanBusiness {
  id: string;
  name: string;
  phone: string | null;
  timezone: string;
  plan: Plan;
}

/** A customer booking that the business's plan can't take this month. */
export class OnlineBookingLimitReached extends Error {}

/**
 * The Free plan's limits: staff members, and online bookings per calendar month. Bookings the
 * business enters itself are never limited (a walk-in shouldn't be turned away by software).
 */
@Injectable()
export class PlanLimits {
  private readonly free: Limits;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationQueue,
    config: ConfigService<Env, true>,
  ) {
    this.free = {
      maxStaff: config.get('FREE_PLAN_MAX_STAFF', { infer: true }),
      maxOnlineBookingsPerMonth: config.get('FREE_PLAN_MONTHLY_BOOKINGS', { infer: true }),
    };
  }

  limits(plan: Plan): Limits {
    return plan === 'FREE' ? this.free : PLAN_LIMITS[plan];
  }

  /** The calendar month (in the business's time zone) that usage is counted in. */
  period(timezone: string, at = new Date()): string {
    return DateTime.fromJSDate(at, { zone: timezone }).toFormat('yyyy-LL');
  }

  /**
   * Counts one online booking, inside the booking's transaction. The conditional upsert is one
   * atomic statement, so two customers booking the 50th slot at once can't both get in; if the
   * booking itself fails, the transaction rolls the count back.
   */
  async countOnlineBooking(tx: Prisma.TransactionClient, business: PlanBusiness): Promise<void> {
    const limit = this.limits(business.plan).maxOnlineBookingsPerMonth;
    const period = this.period(business.timezone);
    const rows = await tx.$queryRaw<{ online_bookings: number }[]>`
      INSERT INTO usage_counters (business_id, period, online_bookings)
      VALUES (${business.id}::uuid, ${period}, 1)
      ON CONFLICT (business_id, period) DO UPDATE
        SET online_bookings = usage_counters.online_bookings + 1
        WHERE ${limit}::int IS NULL OR usage_counters.online_bookings < ${limit}::int
      RETURNING online_bookings`;
    if (rows.length === 0) throw new OnlineBookingLimitReached();
  }

  /** Tells the owner (once a month) that a customer was turned away, and builds the refusal. */
  async refuseOnlineBooking(business: PlanBusiness): Promise<ForbiddenException> {
    const period = this.period(business.timezone);
    const { count } = await this.prisma.usageCounter.updateMany({
      where: { businessId: business.id, period, limitNotifiedAt: null },
      data: { limitNotifiedAt: new Date() },
    });
    if (count > 0) this.notifications.billing(business.id, 'limit-reached', period);
    const contact = business.phone ? ` on ${business.phone}` : '';
    return new ForbiddenException(
      `${business.name} isn't taking more online bookings this month. Please contact them directly${contact}.`,
    );
  }

  async acceptsOnlineBookings(business: PlanBusiness): Promise<boolean> {
    const limit = this.limits(business.plan).maxOnlineBookingsPerMonth;
    if (limit === null) return true;
    return (await this.onlineBookings(business.id, business.timezone)) < limit;
  }

  async onlineBookings(businessId: string, timezone: string): Promise<number> {
    const counter = await this.prisma.usageCounter.findUnique({
      where: { businessId_period: { businessId, period: this.period(timezone) } },
    });
    return counter?.onlineBookings ?? 0;
  }

  /**
   * Before adding (or re-activating) a staff member. Businesses that went back to Free keep
   * the staff they have; they just can't add more.
   */
  async assertCanAddStaff(businessId: string): Promise<void> {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { plan: true },
    });
    const max = this.limits(business.plan).maxStaff;
    if (max === null) return;
    const active = await this.prisma.staffMember.count({ where: { businessId, isActive: true } });
    if (active >= max) {
      const people = max === 1 ? '1 staff member' : `${max} staff members`;
      throw new ForbiddenException(
        `The Free plan includes ${people}. Upgrade to Pro on the Billing page to add more.`,
      );
    }
  }
}
