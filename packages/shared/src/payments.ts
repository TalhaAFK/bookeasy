import { z } from 'zod';

/**
 * How customers pay the business for an appointment.
 *
 * - ONLINE: by card while booking. The slot is held (status AWAITING_PAYMENT) until the payment
 *   goes through, then the booking is confirmed; unpaid holds are released after 30 minutes.
 * - AT_VISIT: at the business, usually after the appointment, in cash, by card or by transfer.
 *   Staff record it with "Mark as paid".
 */
export const PAYMENT_METHODS = ['ONLINE', 'AT_VISIT'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Whether the customer has paid for the booking. REFUNDED: paid online, then refunded. */
export const PAYMENT_STATUSES = ['UNPAID', 'PAID', 'REFUNDED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** How a payment was made. CARD_ONLINE is set by the payment provider; the rest by staff. */
export const PAID_VIA = ['CARD_ONLINE', 'CASH', 'CARD', 'BANK_TRANSFER'] as const;
export type PaidVia = (typeof PAID_VIA)[number];

/** In-person ways to pay: what customers choose when paying at the business, and staff record. */
export const IN_PERSON_PAID_VIA = ['CASH', 'CARD', 'BANK_TRANSFER'] as const;
export type InPersonPaidVia = (typeof IN_PERSON_PAID_VIA)[number];

/**
 * The business's online-payment setting. OFF: customers pay at the business. OPTIONAL: they
 * choose. REQUIRED: they pay by card to book. Card payments need a connected payment account.
 */
export const ONLINE_PAYMENTS = ['OFF', 'OPTIONAL', 'REQUIRED'] as const;
export type OnlinePayments = (typeof ONLINE_PAYMENTS)[number];

/** How long an unpaid online booking holds its slot. */
export const PAYMENT_HOLD_MINUTES = 30;

export interface PaymentDto {
  method: PaymentMethod;
  status: PaymentStatus;
  paidVia: PaidVia | null;
  /** Paying at the business: how the customer said they'll pay, if they said. */
  plannedVia: InPersonPaidVia | null;
  paidAt: string | null;
  refundedAt: string | null;
}

/** `PATCH /businesses/:bid/bookings/:id/payment`: record (or undo) an in-person payment. */
export const recordPaymentSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('PAID'), paidVia: z.enum(IN_PERSON_PAID_VIA) }),
  z.object({ status: z.literal('UNPAID') }),
]);
export type RecordPaymentInput = z.input<typeof recordPaymentSchema>;

/** The business's payment account at the provider (Stripe Connect, or the sandbox). */
export interface PaymentsAccountDto {
  /** NONE: not set up. PENDING: onboarding not finished. ACTIVE: can take card payments. */
  status: 'NONE' | 'PENDING' | 'ACTIVE';
  /** False when the server has no payment provider configured. */
  available: boolean;
}

/** `POST /public/bookings/:token/pay`: where to pay for an unpaid online booking. */
export interface PaymentRedirectDto {
  url: string;
}
