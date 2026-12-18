import { formatMoney } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import type { BillingEmailEvent } from './notification-queue';

/** Everything an email about one booking can mention. Pure data, so templates are unit-tested. */
export interface BookingEmailView {
  business: { name: string; phone: string | null; address: string | null };
  service: { name: string; durationMinutes: number };
  staffName: string;
  customer: { name: string; email: string | null; phone: string | null };
  start: Date;
  timezone: string;
  priceMinor: number;
  currency: string;
  status: string;
  /** e.g. "Paid online by card", "Pay at the business" (paymentLabel). */
  payment: string;
  notes: string | null;
  /** The customer's manage/cancel page. */
  manageUrl: string;
  /** The business's bookings page in the dashboard. */
  dashboardUrl: string;
}

export type CustomerEmailKind =
  | 'confirmed'
  | 'requested'
  | 'approved'
  | 'rescheduled'
  | 'reminder'
  | 'cancelled-by-business'
  | 'cancelled-by-customer';

export type BusinessEmailKind = 'new-booking' | 'cancelled-by-customer';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

interface Copy {
  subject: string;
  heading: string;
  intro: string;
  /** Show "Manage or cancel" (only while the booking can still change). */
  manage: boolean;
}

const PAID_VIA_LABEL: Record<string, string> = {
  CARD_ONLINE: 'online by card',
  CASH: 'in cash',
  CARD: 'by card',
  BANK_TRANSFER: 'by bank transfer',
};

/** The payment line in booking emails. */
const PLANNED_LABEL: Record<string, string> = {
  CASH: 'in cash',
  CARD: 'by card',
  BANK_TRANSFER: 'by bank transfer',
};

export function paymentLabel(b: {
  paymentStatus: string;
  paidVia: string | null;
  plannedPaidVia?: string | null;
}): string {
  if (b.paymentStatus === 'REFUNDED') return 'Refunded to the card it was paid with';
  if (b.paymentStatus === 'PAID') {
    return b.paidVia ? `Paid ${PAID_VIA_LABEL[b.paidVia] ?? ''}`.trim() : 'Paid';
  }
  const planned = b.plannedPaidVia ? PLANNED_LABEL[b.plannedPaidVia] : undefined;
  return planned ? `Pay at the business, ${planned}` : 'Pay at the business';
}

const when = (v: BookingEmailView) =>
  DateTime.fromJSDate(v.start, { zone: v.timezone }).toFormat("cccc d LLLL yyyy 'at' h:mm a");
const shortWhen = (v: BookingEmailView) =>
  DateTime.fromJSDate(v.start, { zone: v.timezone }).toFormat('ccc d LLL, h:mm a');

function customerCopy(kind: CustomerEmailKind, v: BookingEmailView): Copy {
  const first = v.customer.name.split(' ')[0];
  const b = v.business.name;
  switch (kind) {
    case 'confirmed':
      return {
        subject: `Booking confirmed: ${v.service.name}, ${shortWhen(v)}`,
        heading: "You're booked!",
        intro: `Hi ${first}, your appointment at ${b} is confirmed. See you then.`,
        manage: true,
      };
    case 'requested':
      return {
        subject: `Booking request received: ${v.service.name}, ${shortWhen(v)}`,
        heading: 'Booking requested',
        intro: `Hi ${first}, thanks for booking with ${b}. They'll confirm your appointment soon, and we'll email you when they do. The time is held for you meanwhile.`,
        manage: true,
      };
    case 'approved':
      return {
        subject: `${b} confirmed your booking: ${shortWhen(v)}`,
        heading: 'Your booking is confirmed',
        intro: `Hi ${first}, good news: ${b} has confirmed your appointment.`,
        manage: true,
      };
    case 'rescheduled':
      return {
        subject: `Your booking has moved: ${shortWhen(v)}`,
        heading: 'Your booking has a new time',
        intro: `Hi ${first}, ${b} has moved your appointment. Here are the new details.`,
        manage: true,
      };
    case 'reminder':
      return {
        subject: `Reminder: ${v.service.name} at ${b}, ${shortWhen(v)}`,
        heading: 'See you soon',
        intro: `Hi ${first}, a reminder of your appointment at ${b}. If you can't make it, please cancel so someone else can have the time.`,
        manage: true,
      };
    case 'cancelled-by-business':
      return {
        subject: `Booking cancelled: ${v.service.name}, ${shortWhen(v)}`,
        heading: 'Your booking was cancelled',
        intro: `Hi ${first}, ${b} has cancelled your appointment. Please contact them${v.business.phone ? ` on ${v.business.phone}` : ''} or book another time.`,
        manage: false,
      };
    case 'cancelled-by-customer':
      return {
        subject: `You cancelled your booking: ${shortWhen(v)}`,
        heading: 'Booking cancelled',
        intro: `Hi ${first}, your appointment at ${b} is cancelled, as you asked. Nothing more to do.`,
        manage: false,
      };
  }
}

function businessCopy(kind: BusinessEmailKind, v: BookingEmailView): Copy {
  const pending = v.status === 'PENDING';
  switch (kind) {
    case 'new-booking':
      return {
        subject: `${pending ? 'New booking request' : 'New booking'}: ${v.customer.name}, ${shortWhen(v)}`,
        heading: pending ? 'New booking: please confirm' : 'New booking',
        intro: pending
          ? `${v.customer.name} asked for an appointment. It holds the time until you confirm or cancel it in the dashboard.`
          : `${v.customer.name} booked online.`,
        manage: false,
      };
    case 'cancelled-by-customer':
      return {
        subject: `Cancelled by customer: ${v.customer.name}, ${shortWhen(v)}`,
        heading: 'A customer cancelled',
        intro: `${v.customer.name} cancelled their appointment. The time is free to book again.`,
        manage: false,
      };
  }
}

export function renderCustomerEmail(kind: CustomerEmailKind, v: BookingEmailView): RenderedEmail {
  const copy = customerCopy(kind, v);
  const rows: [string, string][] = [
    ['Service', `${v.service.name} (${v.service.durationMinutes} min)`],
    ['With', v.staffName],
    ['When', when(v)],
    ['Price', formatMoney(v.priceMinor, v.currency)],
    ['Payment', v.payment],
  ];
  if (v.business.address) rows.push(['Where', v.business.address]);
  if (v.business.phone) rows.push(['Phone', v.business.phone]);
  const button = copy.manage ? { label: 'Manage or cancel booking', url: v.manageUrl } : null;
  return layout(copy, rows, button, v.business.name);
}

export function renderBusinessEmail(kind: BusinessEmailKind, v: BookingEmailView): RenderedEmail {
  const copy = businessCopy(kind, v);
  const contact = [v.customer.email, v.customer.phone].filter(Boolean).join(' · ');
  const rows: [string, string][] = [
    ['Customer', v.customer.name],
    ...(contact ? ([['Contact', contact]] as [string, string][]) : []),
    ['Service', `${v.service.name} (${v.service.durationMinutes} min)`],
    ['With', v.staffName],
    ['When', when(v)],
    ['Price', formatMoney(v.priceMinor, v.currency)],
    ['Payment', v.payment],
    ...(v.notes ? ([['Notes', v.notes]] as [string, string][]) : []),
  ];
  return layout(copy, rows, { label: 'Open bookings', url: v.dashboardUrl }, v.business.name);
}

/** What an email about the business's plan can mention. */
export interface BillingEmailView {
  businessName: string;
  /** e.g. "December 2026" */
  monthLabel: string;
  /** e.g. "1 January" */
  nextMonthStart: string;
  onlineBookings: number;
  freeLimits: { maxStaff: number | null; maxOnlineBookingsPerMonth: number | null };
  /** Next renewal of a Pro subscription, already formatted. */
  renewsOn: string | null;
  billingUrl: string;
}

export function renderBillingEmail(kind: BillingEmailEvent, v: BillingEmailView): RenderedEmail {
  const bookings = v.freeLimits.maxOnlineBookingsPerMonth;
  const staff = v.freeLimits.maxStaff;
  const freeSummary = [
    bookings === null ? null : `${bookings} online bookings a month`,
    staff === null ? null : `${staff} staff member${staff === 1 ? '' : 's'}`,
  ]
    .filter(Boolean)
    .join(' and ');
  const upgrade = { label: 'Upgrade to Pro', url: v.billingUrl };
  switch (kind) {
    case 'limit-reached':
      return layout(
        {
          subject: `A customer couldn't book online: ${v.businessName} has used this month's bookings`,
          heading: "You've used this month's online bookings",
          intro: `A customer just tried to book online, but ${v.businessName} has used all ${bookings ?? ''} online bookings in the Free plan for ${v.monthLabel}. Online booking opens again on ${v.nextMonthStart}, or right away if you upgrade to Pro. You can still add bookings yourself in the dashboard.`,
          manage: false,
        },
        [
          ['Plan', 'Free'],
          [
            'Online bookings',
            `${v.onlineBookings} of ${bookings ?? 'unlimited'} in ${v.monthLabel}`,
          ],
        ],
        upgrade,
        v.businessName,
      );
    case 'payment-failed':
      return layout(
        {
          subject: `Your BookEasy Pro payment didn't go through`,
          heading: "We couldn't take your Pro payment",
          intro: `The card on file for ${v.businessName} was declined. We'll try again over the next few days; to keep Pro without a break, update your card.`,
          manage: false,
        },
        [['Plan', 'Pro (payment due)']],
        { label: 'Update card', url: v.billingUrl },
        v.businessName,
      );
    case 'pro-started':
      return layout(
        {
          subject: `${v.businessName} is now on BookEasy Pro`,
          heading: 'Welcome to Pro',
          intro: `Thanks for upgrading. ${v.businessName} now has unlimited online bookings and staff.`,
          manage: false,
        },
        [['Plan', 'Pro'], ...(v.renewsOn ? ([['Renews', v.renewsOn]] as [string, string][]) : [])],
        { label: 'Open billing', url: v.billingUrl },
        v.businessName,
      );
    case 'pro-ended':
      return layout(
        {
          subject: `${v.businessName} is back on the Free plan`,
          heading: 'Your Pro plan has ended',
          intro: `${v.businessName} is on the Free plan again. Your bookings and staff are all kept; the Free plan includes ${freeSummary}.`,
          manage: false,
        },
        [['Plan', 'Free']],
        upgrade,
        v.businessName,
      );
  }
}

function layout(
  copy: Copy,
  rows: [string, string][],
  button: { label: string; url: string } | null,
  businessName: string,
): RenderedEmail {
  const table = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 16px 6px 0;color:#6b7280;vertical-align:top;white-space:nowrap">${esc(label)}</td><td style="padding:6px 0;color:#111827">${esc(value)}</td></tr>`,
    )
    .join('');
  const cta = button
    ? `<p style="margin:24px 0 0"><a href="${esc(button.url)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${esc(button.label)}</a></p>`
    : '';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(copy.subject)}</title></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:10px;padding:28px">
<tr><td>
<p style="margin:0 0 4px;color:#6b7280;font-size:13px">${esc(businessName)}</p>
<h1 style="margin:0 0 12px;font-size:22px;color:#111827">${esc(copy.heading)}</h1>
<p style="margin:0 0 20px;color:#374151">${esc(copy.intro)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="background:#f9fafb;border-radius:8px;padding:12px 16px;width:100%">${table}</table>
${cta}
</td></tr></table>
<p style="margin:16px 0 0;color:#9ca3af;font-size:12px">Sent by BookEasy on behalf of ${esc(businessName)}.</p>
</td></tr></table>
</body></html>`;
  const text = [
    copy.heading,
    '',
    copy.intro,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...(button ? ['', `${button.label}: ${button.url}`] : []),
    '',
    `Sent by BookEasy on behalf of ${businessName}.`,
  ].join('\n');
  return { subject: copy.subject, html, text };
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
