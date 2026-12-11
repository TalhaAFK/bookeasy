import type { BookingDto, BookingStatus } from '@bookeasy/shared';

export const STATUS_LABEL: Record<BookingStatus, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  NO_SHOW: 'No-show',
  CANCELLED: 'Cancelled',
};

/** Badge colours. Every badge also carries its label, so colour is never the only signal. */
export const STATUS_STYLE: Record<BookingStatus, string> = {
  PENDING: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  CONFIRMED: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  COMPLETED: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  NO_SHOW: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
  CANCELLED: 'bg-muted text-muted-foreground',
};

/** The button label for moving a booking to each status. */
export const ACTION_LABEL: Record<Exclude<BookingStatus, 'PENDING'>, string> = {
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
