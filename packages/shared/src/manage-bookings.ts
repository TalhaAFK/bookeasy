import { z } from 'zod';
import { emailSchema } from './auth.js';
import { BOOKING_STATUSES, localDateSchema, type BookingStatus } from './booking.js';
import { PAYMENT_STATUSES, type PaymentDto } from './payments.js';

export const BOOKING_SOURCES = ['WEB', 'ASSISTANT', 'DASHBOARD'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

/**
 * The booking lifecycle: which status changes the dashboard allows. The API enforces it and
 * the UI uses it to show only the actions that will succeed.
 *
 * CANCELLED is final: reinstating a booking could collide with one made in its place since.
 * COMPLETED and NO_SHOW can be swapped to correct a mis-click.
 */
export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  // Confirming without the card payment means the customer pays at the business instead.
  AWAITING_PAYMENT: ['CONFIRMED', 'CANCELLED'],
  PENDING: ['CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'],
  CONFIRMED: ['CANCELLED', 'COMPLETED', 'NO_SHOW'],
  COMPLETED: ['NO_SHOW'],
  NO_SHOW: ['COMPLETED'],
  CANCELLED: [],
};

/** Outcomes that can only be recorded once the appointment has started. */
const OUTCOMES: readonly BookingStatus[] = ['COMPLETED', 'NO_SHOW'];

interface BookingState {
  status: BookingStatus;
  /** ISO string or Date of the appointment's start. */
  start: string | Date;
}

export function allowedTransitions(booking: BookingState, now: Date = new Date()): BookingStatus[] {
  const started = new Date(booking.start).getTime() <= now.getTime();
  return BOOKING_TRANSITIONS[booking.status].filter((s) => started || !OUTCOMES.includes(s));
}

/** Only bookings that are still going to happen can be moved. */
export function canReschedule(booking: BookingState, now: Date = new Date()): boolean {
  const active = booking.status === 'PENDING' || booking.status === 'CONFIRMED';
  return active && new Date(booking.start).getTime() > now.getTime();
}

/**
 * Customers can cancel from their manage link until the appointment starts, including a
 * booking whose card payment they haven't finished.
 */
export function canCancelOnline(booking: BookingState, now: Date = new Date()): boolean {
  if (booking.status === 'AWAITING_PAYMENT') return true;
  return canReschedule(booking, now);
}

/** Empty form fields arrive as ""; treat them as absent. */
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalText = (max: number) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

/** `GET /businesses/:bid/bookings` */
export const bookingListQuerySchema = z.object({
  /** Bookings starting at or after this instant. */
  from: z.iso.datetime({ offset: true }).optional(),
  /** Bookings starting before this instant. */
  to: z.iso.datetime({ offset: true }).optional(),
  status: z.enum(BOOKING_STATUSES).optional(),
  staffId: z.uuid().optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  order: z.enum(['asc', 'desc']).default('asc'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type BookingListQuery = z.input<typeof bookingListQuerySchema>;

/** `GET /businesses/:bid/availability` — like the public one, plus the booking being moved. */
export const dashboardAvailabilityQuerySchema = z.object({
  serviceId: z.uuid(),
  staffId: z.uuid().optional(),
  date: localDateSchema,
  /** When rescheduling: treat this booking's current time as free. */
  excludeBookingId: z.uuid().optional(),
});
export type DashboardAvailabilityQuery = z.input<typeof dashboardAvailabilityQuerySchema>;

/**
 * `POST /businesses/:bid/bookings` — a booking taken by phone or for a walk-in. Unlike the
 * public form, email is optional (many customers only give a phone number), but there must be
 * a way to reach the customer.
 */
export const manualBookingSchema = z.object({
  serviceId: z.uuid(),
  staffId: z.uuid().optional(),
  start: z.iso.datetime({ offset: true }),
  customer: z
    .object({
      name: z.string().trim().min(2, 'Enter the customer’s name').max(100),
      email: z.preprocess(blankToUndefined, emailSchema.optional()),
      phone: optionalText(30),
    })
    .refine((c) => c.email !== undefined || c.phone !== undefined, {
      message: 'Enter a phone number or an email',
      path: ['phone'],
    }),
  notes: optionalText(500),
});
export type ManualBookingInput = z.input<typeof manualBookingSchema>;

/** `PATCH /businesses/:bid/bookings/:id/status` */
export const updateBookingStatusSchema = z.object({
  status: z.enum(['CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW']),
});
export type UpdateBookingStatusInput = z.input<typeof updateBookingStatusSchema>;

/** `POST /businesses/:bid/bookings/:id/reschedule` */
export const rescheduleBookingSchema = z.object({
  start: z.iso.datetime({ offset: true }),
  /** Omit to keep the same staff member. */
  staffId: z.uuid().optional(),
});
export type RescheduleBookingInput = z.input<typeof rescheduleBookingSchema>;

/** `GET /businesses/:bid/stats` */
export const statsQuerySchema = z.object({
  weeks: z.coerce.number().int().min(1).max(26).default(8),
});

export interface BookingDto {
  id: string;
  status: BookingStatus;
  source: BookingSource;
  /** UTC ISO instants. */
  start: string;
  end: string;
  /** The price when booked, in minor units; later price changes don't rewrite history. */
  priceMinor: number;
  notes: string | null;
  createdAt: string;
  cancelledAt: string | null;
  service: { id: string; name: string; durationMinutes: number };
  staff: { id: string; displayName: string };
  customer: { id: string; name: string; email: string | null; phone: string | null };
  payment: PaymentDto;
}

export interface StatsWeekDto {
  /** Monday of the week, "YYYY-MM-DD" in the business's time zone. */
  weekStart: string;
  /** Bookings that weren't cancelled. */
  bookings: number;
  completed: number;
  noShows: number;
  cancelled: number;
  /** Price of bookings that weren't cancelled or no-shows (minor units). */
  revenueMinor: number;
  /** Price of bookings marked paid (minor units): money actually received. */
  collectedMinor: number;
}

export interface StatsDto {
  timezone: string;
  currency: string;
  /** Oldest first; the last entry is the current week. */
  weeks: StatsWeekDto[];
  totals: {
    bookings: number;
    completed: number;
    noShows: number;
    cancelled: number;
    /** NO_SHOW / (COMPLETED + NO_SHOW): only bookings whose outcome was recorded. Null if none. */
    noShowRate: number | null;
    revenueMinor: number;
    collectedMinor: number;
  };
  /** Non-cancelled bookings starting today (business's time zone). */
  today: number;
  /** Non-cancelled bookings from now on. */
  upcoming: number;
  /** Upcoming bookings waiting for the owner to confirm them. */
  pending: number;
}
