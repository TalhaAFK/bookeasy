import { Injectable } from '@nestjs/common';
import type { StatsDto, StatsWeekDto } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import { PrismaService } from '../prisma/prisma.service';
import { statsRange, summariseWeeks, weekStarts } from './stats';

interface WeekRow {
  week_start: string;
  bookings: bigint;
  completed: bigint;
  no_shows: bigint;
  cancelled: bigint;
  revenue_minor: bigint;
  collected_minor: bigint;
}

@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  async stats(businessId: string, weeks: number, now = new Date()): Promise<StatsDto> {
    const business = await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } });
    const tz = business.timezone;
    const starts = weekStarts(now, tz, weeks);
    const { from, to } = statsRange(starts, tz);

    // Grouping happens in Postgres, so the cost doesn't grow with the number of bookings sent
    // over the wire. `AT TIME ZONE` turns each instant into the business's local time, and
    // date_trunc('week') gives its Monday. Values are bound parameters, never concatenated.
    const rows = await this.prisma.$queryRaw<WeekRow[]>`
      SELECT
        to_char(date_trunc('week', start_at AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS week_start,
        count(*) FILTER (WHERE status NOT IN ('CANCELLED', 'AWAITING_PAYMENT')) AS bookings,
        count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
        count(*) FILTER (WHERE status = 'NO_SHOW') AS no_shows,
        count(*) FILTER (WHERE status = 'CANCELLED') AS cancelled,
        coalesce(sum(price_minor) FILTER (WHERE status IN ('PENDING', 'CONFIRMED', 'COMPLETED')), 0)
          AS revenue_minor,
        coalesce(sum(price_minor) FILTER (WHERE payment_status = 'PAID'), 0) AS collected_minor
      FROM bookings
      WHERE business_id = ${businessId}::uuid AND start_at >= ${from} AND start_at < ${to}
      GROUP BY 1`;

    const todayStart = DateTime.fromJSDate(now, { zone: tz }).startOf('day');
    const active = {
      businessId,
      status: { notIn: ['CANCELLED' as const, 'AWAITING_PAYMENT' as const] },
    };
    const [today, upcoming, pending] = await Promise.all([
      this.prisma.booking.count({
        where: {
          ...active,
          startAt: { gte: todayStart.toJSDate(), lt: todayStart.plus({ days: 1 }).toJSDate() },
        },
      }),
      this.prisma.booking.count({ where: { ...active, startAt: { gte: now } } }),
      this.prisma.booking.count({
        where: { businessId, status: 'PENDING', startAt: { gte: now } },
      }),
    ]);

    return {
      timezone: tz,
      currency: business.currency,
      ...summariseWeeks(rows.map(toWeek), starts),
      today,
      upcoming,
      pending,
    };
  }
}

function toWeek(row: WeekRow): StatsWeekDto {
  return {
    weekStart: row.week_start,
    bookings: Number(row.bookings),
    completed: Number(row.completed),
    noShows: Number(row.no_shows),
    cancelled: Number(row.cancelled),
    revenueMinor: Number(row.revenue_minor),
    collectedMinor: Number(row.collected_minor),
  };
}
