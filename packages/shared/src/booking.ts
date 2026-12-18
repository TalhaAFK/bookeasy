import { z } from 'zod';
import { emailSchema } from './auth.js';
import {
  IN_PERSON_PAID_VIA,
  PAYMENT_METHODS,
  type OnlinePayments,
  type PaymentDto,
} from './payments.js';

export const BOOKING_STATUSES = [
  /** Held for an online card payment; confirmed when it goes through, released if it doesn't. */
  'AWAITING_PAYMENT',
  'PENDING',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** A real calendar date as "YYYY-MM-DD" (rejects 2027-02-30). */
export const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((d) => {
    const parsed = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(d);
  }, 'Not a real date');

/** `GET /public/b/:slug/availability` — one local date in the business's time zone. */
export const availabilityQuerySchema = z.object({
  serviceId: z.uuid(),
  /** Omit for "any available staff member". */
  staffId: z.uuid().optional(),
  date: localDateSchema,
});
export type AvailabilityQuery = z.input<typeof availabilityQuerySchema>;

/** Empty form fields arrive as ""; store them as absent. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

/** `POST /public/b/:slug/bookings` */
export const createBookingSchema = z.object({
  serviceId: z.uuid(),
  /** Omit for "any available staff member"; the server picks the least busy one. */
  staffId: z.uuid().optional(),
  /** A slot start exactly as returned by availability; must carry an offset (ADR 0007). */
  start: z.iso.datetime({ offset: true }),
  customer: z.object({
    name: z.string().trim().min(2, 'Enter your name').max(100),
    email: emailSchema,
    phone: optionalText(30),
  }),
  notes: optionalText(500),
  /** Ignored unless the business takes card payments (and forced to ONLINE if it requires them). */
  paymentMethod: z.enum(PAYMENT_METHODS).default('AT_VISIT'),
  /** Paying at the business: how the customer will pay (cash, card machine, bank transfer). */
  plannedPaidVia: z.enum(IN_PERSON_PAID_VIA).optional(),
});
export type CreateBookingInput = z.input<typeof createBookingSchema>;

export interface PublicServiceDto {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceMinor: number;
}

export interface PublicStaffDto {
  id: string;
  displayName: string;
  serviceIds: string[];
}

/** What a customer sees on the public booking page. No emails or internal settings. */
export interface PublicBusinessDto {
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  phone: string | null;
  address: string | null;
  maxAdvanceDays: number;
  /** Whether customers can, or must, pay by card when booking. */
  onlinePayments: OnlinePayments;
  /** False when the business's Free plan has used this month's online bookings. */
  acceptingOnlineBookings: boolean;
  /** Active services that at least one active staff member performs. */
  services: PublicServiceDto[];
  staff: PublicStaffDto[];
}

export interface AvailableSlotDto {
  /** UTC ISO instant; send it back unchanged as `start` when booking. */
  start: string;
  staffIds: string[];
}

export interface AvailabilityDto {
  date: string;
  timezone: string;
  slots: AvailableSlotDto[];
}

export interface BookingConfirmationDto {
  id: string;
  status: Extract<BookingStatus, 'AWAITING_PAYMENT' | 'PENDING' | 'CONFIRMED'>;
  start: string;
  end: string;
  timezone: string;
  service: { name: string; durationMinutes: number; priceMinor: number; currency: string };
  staff: { displayName: string };
  customer: { name: string; email: string };
  /** Secret for the customer's manage/cancel page, /booking/<token>. Only its hash is stored. */
  manageToken: string;
  payment: PaymentDto;
  /** For a card payment: the payment page to send the customer to now. */
  checkoutUrl: string | null;
}

/** What the customer's manage page (`GET /public/bookings/:token`) shows. */
export interface ManagedBookingDto {
  status: BookingStatus;
  start: string;
  end: string;
  timezone: string;
  business: { name: string; slug: string; phone: string | null; address: string | null };
  service: { name: string; durationMinutes: number; priceMinor: number; currency: string };
  staff: { displayName: string };
  customer: { name: string };
  /** Upcoming and not cancelled: the customer can still cancel online. */
  canCancel: boolean;
  payment: PaymentDto;
  /** Waiting for a card payment that the customer can still make (POST …/pay). */
  canPay: boolean;
  /** Until when the slot is held for the card payment. */
  holdExpiresAt: string | null;
}
