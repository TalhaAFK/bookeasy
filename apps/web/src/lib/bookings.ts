import type { BookingDto, BookingStatus, PaidVia, PaymentDto } from '@bookeasy/shared';

export const STATUS_LABEL: Record<BookingStatus, string> = {
  AWAITING_PAYMENT: 'Awaiting payment',
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  NO_SHOW: 'No-show',
  CANCELLED: 'Cancelled',
};

/** Badge colours. Every badge also carries its label, so colour is never the only signal. */
export const STATUS_STYLE: Record<BookingStatus, string> = {
  AWAITING_PAYMENT: 'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200',
  PENDING: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  CONFIRMED: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  COMPLETED: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  NO_SHOW: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
  CANCELLED: 'bg-muted text-muted-foreground',
};

/** The button label for moving a booking to each status. */
export const ACTION_LABEL: Record<
  Exclude<BookingStatus, 'PENDING' | 'AWAITING_PAYMENT'>,
  string
> = {
  CONFIRMED: 'Confirm',
  COMPLETED: 'Mark completed',
  NO_SHOW: 'Mark no-show',
  CANCELLED: 'Cancel booking',
};

export const SOURCE_LABEL: Record<BookingDto['source'], string> = {
  WEB: 'Booking page',
  ASSISTANT: 'AI assistant',
  DASHBOARD: 'Added by staff',
};

export const PAID_VIA_LABEL: Record<PaidVia, string> = {
  CARD_ONLINE: 'Card (online)',
  CASH: 'Cash',
  CARD: 'Card machine',
  BANK_TRANSFER: 'Bank transfer',
};

/** The payment badge's text: "Paid · Cash", "Unpaid", "Refunded". */
export function paymentLabel(payment: PaymentDto): string {
  if (payment.status === 'REFUNDED') return 'Refunded';
  if (payment.status === 'PAID') {
    return payment.paidVia ? `Paid · ${PAID_VIA_LABEL[payment.paidVia]}` : 'Paid';
  }
  if (payment.method === 'ONLINE') return 'Unpaid · card';
  return payment.plannedVia ? `Unpaid · ${PLANNED_LABEL[payment.plannedVia]}` : 'Unpaid';
}

/** What the customer said they'd pay with, in the "Unpaid · …" badge. */
const PLANNED_LABEL: Record<Exclude<PaidVia, 'CARD_ONLINE'>, string> = {
  CASH: 'will pay cash',
  CARD: 'will pay by card',
  BANK_TRANSFER: 'will transfer',
};

export const PAYMENT_STYLE: Record<PaymentDto['status'], string> = {
  PAID: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  UNPAID: 'bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200',
  REFUNDED: 'bg-muted text-muted-foreground',
};
