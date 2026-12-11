import { DateTime } from 'luxon';

/**
 * The slot engine: turns weekly working hours and busy time into bookable start times.
 *
 * Pure and synchronous on purpose — no database, no clock (`now` is passed in) — so it can be
 * tested exhaustively and reused by the availability endpoint, booking validation and the
 * AI assistant (M7). Callers load the data; this decides.
 *
 * Working hours are local wall-clock minutes in the business's time zone (ADR 0007). Each
 * interval's bounds are converted to UTC for the requested date, which is where daylight
 * saving is handled; the candidate grid then steps through real (UTC) time.
 */

export interface WorkingIntervalRow {
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** Minutes after local midnight; endMinute may be 1440 (24:00). */
  startMinute: number;
  endMinute: number;
}

/** A half-open busy period [start, end): an existing booking (to its blockedUntil) or time off. */
export interface BusyPeriod {
  start: Date;
  end: Date;
}

export interface StaffSchedule {
  id: string;
  /** Weekly intervals; only those on the requested date's weekday are used. */
  intervals: WorkingIntervalRow[];
  busy: BusyPeriod[];
}

export interface SlotEngineInput {
  /** Local calendar date in the business's zone, "YYYY-MM-DD". */
  date: string;
  now: Date;
  timezone: string;
  slotStepMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  durationMinutes: number;
  bufferAfterMinutes: number;
  /** In order of preference; `staffIds` in each slot keeps this order. */
  staff: StaffSchedule[];
}

export interface Slot {
  /** UTC ISO instant. */
  start: string;
  /** Staff members free for the whole service (plus buffer) from this start. */
  staffIds: string[];
}

const MINUTE = 60_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function computeSlots(input: SlotEngineInput): Slot[] {
  const day = parseLocalDate(input.date, input.timezone);

  const today = DateTime.fromJSDate(input.now, { zone: input.timezone }).toISODate()!;
  const lastBookableDay = DateTime.fromISO(today, { zone: input.timezone })
    .plus({ days: input.maxAdvanceDays })
    .toISODate()!;
  if (input.date < today || input.date > lastBookableDay) return [];

  const earliestStart = input.now.getTime() + input.minLeadMinutes * MINUTE;
  const serviceMs = input.durationMinutes * MINUTE;
  const blockedMs = (input.durationMinutes + input.bufferAfterMinutes) * MINUTE;
  const stepMs = input.slotStepMinutes * MINUTE;

  const freeStaffByStart = new Map<number, string[]>();

  for (const staff of input.staff) {
    for (const interval of staff.intervals) {
      if (interval.weekday !== day.weekday) continue;
      const intervalStart = atLocalMinute(day, interval.startMinute);
      const intervalEnd = atLocalMinute(day, interval.endMinute);

      // The service must finish within working hours; its buffer may run past closing.
      for (let start = intervalStart; start + serviceMs <= intervalEnd; start += stepMs) {
        if (start < earliestStart) continue;
        const blockedUntil = start + blockedMs;
        const clashes = staff.busy.some(
          (b) => b.start.getTime() < blockedUntil && start < b.end.getTime(),
        );
        if (clashes) continue;

        const free = freeStaffByStart.get(start) ?? [];
        if (!free.includes(staff.id)) free.push(staff.id);
        freeStaffByStart.set(start, free);
      }
    }
  }

  return [...freeStaffByStart.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, staffIds]) => ({ start: new Date(start).toISOString(), staffIds }));
}

/** The local day [midnight, next midnight) as UTC instants, for loading busy time. */
export function localDayRange(date: string, timezone: string): { start: Date; end: Date } {
  const day = parseLocalDate(date, timezone);
  return { start: day.toJSDate(), end: day.plus({ days: 1 }).toJSDate() };
}

function parseLocalDate(date: string, timezone: string): DateTime {
  const day = ISO_DATE.test(date) ? DateTime.fromISO(date, { zone: timezone }) : null;
  if (!day?.isValid) throw new RangeError(`Invalid date "${date}" in zone ${timezone}`);
  return day.startOf('day');
}

/**
 * The instant (epoch ms) of a local wall-clock minute on `day`. A time inside a DST gap is
 * moved forward by Luxon (02:30 on spring-forward day → 03:30), and 1440 means next midnight.
 */
function atLocalMinute(day: DateTime, minuteOfDay: number): number {
  if (minuteOfDay >= 24 * 60) return day.plus({ days: 1 }).startOf('day').toMillis();
  return DateTime.fromObject(
    {
      year: day.year,
      month: day.month,
      day: day.day,
      hour: Math.floor(minuteOfDay / 60),
      minute: minuteOfDay % 60,
    },
    { zone: day.zone },
  ).toMillis();
}
