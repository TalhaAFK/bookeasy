import type { StatsDto, StatsWeekDto } from '@bookeasy/shared';
import { DateTime } from 'luxon';

/**
 * Pure helpers for the stats endpoint; the database does the counting (StatsService).
 *
 * Definitions, so the numbers can be explained:
 * - A week runs Monday 00:00 to Monday 00:00 in the business's time zone.
 * - "Bookings" excludes cancellations.
 * - No-show rate = no-shows / (completed + no-shows): only bookings whose outcome the owner
 *   recorded. Past bookings still marked CONFIRMED are unknown, not counted as either.
 * - Revenue estimate = price of bookings that weren't cancelled or no-shows, i.e. what was
 *   earned (completed) plus what is expected (pending/confirmed), at the price when booked.
 * - Collected = price of bookings marked paid (online or in person), whatever their status;
 *   refunds don't count. Unpaid card-payment holds count nowhere.
 */

/** Mondays ("YYYY-MM-DD") of the last `weeks` weeks, oldest first, ending with this week. */
export function weekStarts(now: Date, timezone: string, weeks: number): string[] {
  const thisWeek = DateTime.fromJSDate(now, { zone: timezone }).startOf('week');
  return Array.from({ length: weeks }, (_, i) =>
    thisWeek.minus({ weeks: weeks - 1 - i }).toISODate()!,
  );
}

/** UTC bounds of those weeks: [first Monday, the Monday after this week). */
export function statsRange(starts: string[], timezone: string): { from: Date; to: Date } {
  const first = DateTime.fromISO(starts[0]!, { zone: timezone });
  const last = DateTime.fromISO(starts.at(-1)!, { zone: timezone });
  return { from: first.toJSDate(), to: last.plus({ weeks: 1 }).toJSDate() };
}

/** Fills weeks without bookings with zeros and adds up the totals. */
export function summariseWeeks(
  rows: StatsWeekDto[],
  starts: string[],
): Pick<StatsDto, 'weeks' | 'totals'> {
  const byWeek = new Map(rows.map((r) => [r.weekStart, r]));
  const weeks = starts.map(
    (weekStart) =>
      byWeek.get(weekStart) ?? {
        weekStart,
        bookings: 0,
        completed: 0,
        noShows: 0,
        cancelled: 0,
        revenueMinor: 0,
        collectedMinor: 0,
      },
  );
  const sum = (key: keyof Omit<StatsWeekDto, 'weekStart'>) =>
    weeks.reduce((total, w) => total + w[key], 0);
  const completed = sum('completed');
  const noShows = sum('noShows');
  return {
    weeks,
    totals: {
      bookings: sum('bookings'),
      completed,
      noShows,
      cancelled: sum('cancelled'),
      noShowRate: completed + noShows === 0 ? null : noShows / (completed + noShows),
      revenueMinor: sum('revenueMinor'),
      collectedMinor: sum('collectedMinor'),
    },
  };
}
