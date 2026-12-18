import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import type { Prisma } from '../generated/prisma/client';
import { ManageLinks } from '../manage-links/manage-links.service';
import { PrismaService } from '../prisma/prisma.service';
import { DateTime } from 'luxon';
import { PlanLimits } from '../billing/plan-limits.service';
import {
  renderBillingEmail,
  renderBusinessEmail,
  renderCustomerEmail,
  type BookingEmailView,
  type BusinessEmailKind,
  type CustomerEmailKind,
  paymentLabel,
} from './email-templates';
import { MAIL_TRANSPORT, type MailTransport } from './mail-transport';
import { NotificationQueue, type BillingEmailEvent, type EmailJob } from './notification-queue';

const ACTIVE: ('PENDING' | 'CONFIRMED')[] = ['PENDING', 'CONFIRMED'];
// Logins like the local test accounts ("b1") aren't addresses; skip them instead of failing.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const include = {
  business: {
    select: { name: true, phone: true, address: true, email: true, timezone: true, currency: true },
  },
  service: { select: { name: true, durationMinutes: true } },
  staff: { select: { displayName: true, email: true, isActive: true } },
  customer: { select: { name: true, email: true, phone: true } },
} as const;
type Booking = Prisma.BookingGetPayload<{ include: typeof include }>;

/**
 * Worker side: turns one queued job into emails. Every job re-reads the booking, so an email
 * describes the booking as it is now, and a job made stale by a later change does nothing.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly leadMs: number;
  private readonly from: string;
  private readonly webOrigin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly links: ManageLinks,
    private readonly queue: NotificationQueue,
    private readonly limits: PlanLimits,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    config: ConfigService<Env, true>,
  ) {
    this.leadMs = config.get('REMINDER_LEAD_MINUTES', { infer: true }) * 60_000;
    this.from = config.get('MAIL_FROM', { infer: true });
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true });
  }

  async handle(job: EmailJob): Promise<void> {
    if (job.kind === 'sweep') {
      await this.sweep();
      return;
    }
    if (job.kind === 'billing') {
      await this.billing(job.businessId, job.event);
      return;
    }
    const booking = await this.prisma.booking.findUnique({
      where: { id: job.bookingId },
      include,
    });
    if (!booking) return; // deleted with its business
    const active = (ACTIVE as string[]).includes(booking.status);

    switch (job.kind) {
      case 'booking-created': {
        if (!active) return;
        const view = await this.view(booking);
        const kind = booking.status === 'PENDING' ? 'requested' : 'confirmed';
        await this.toCustomer(booking, kind, view);
        // The business already knows about bookings it entered itself.
        if (booking.source !== 'DASHBOARD') await this.toBusiness(booking, 'new-booking', view);
        return;
      }
      case 'booking-confirmed':
        if (booking.status !== 'CONFIRMED') return;
        return this.toCustomer(booking, 'approved', await this.view(booking));
      case 'booking-cancelled': {
        if (booking.status !== 'CANCELLED') return;
        const view = await this.view(booking);
        if (job.by === 'business') return this.toCustomer(booking, 'cancelled-by-business', view);
        await this.toCustomer(booking, 'cancelled-by-customer', view);
        return this.toBusiness(booking, 'cancelled-by-customer', view);
      }
      case 'booking-rescheduled':
        // Moved again since: the job for the newest time sends the email.
        if (!active || booking.startAt.toISOString() !== job.startAt) return;
        return this.toCustomer(booking, 'rescheduled', await this.view(booking));
      case 'reminder':
        return this.remind(booking, job.startAt);
    }
  }

  /**
   * Claims the reminder in the database before sending, so two copies of the job (the delayed
   * one and the sweeper's) can't both send. If sending fails, the claim is released for the retry.
   */
  private async remind(booking: Booking, startAt: string): Promise<void> {
    const { count } = await this.prisma.booking.updateMany({
      where: {
        id: booking.id,
        startAt: new Date(startAt),
        status: { in: ACTIVE },
        reminderSentAt: null,
      },
      data: { reminderSentAt: new Date() },
    });
    if (count === 0) return; // cancelled, moved, or already reminded
    try {
      await this.toCustomer(booking, 'reminder', await this.view(booking));
    } catch (error) {
      await this.prisma.booking.update({
        where: { id: booking.id },
        data: { reminderSentAt: null },
      });
      throw error;
    }
  }

  /**
   * Runs every 15 minutes. Queues reminders that are due but were never queued or got lost
   * (Redis restarted, the booking was made while Redis was down). Bookings made inside the
   * reminder window are skipped: their confirmation email is the reminder.
   */
  async sweep(now = new Date(), businessId?: string): Promise<number> {
    const due = await this.prisma.booking.findMany({
      where: {
        ...(businessId ? { businessId } : {}),
        status: { in: ACTIVE },
        reminderSentAt: null,
        startAt: { gt: now, lte: new Date(now.getTime() + this.leadMs) },
      },
      select: { id: true, startAt: true, createdAt: true },
      orderBy: { startAt: 'asc' },
      take: 500,
    });
    const wanted = due.filter((b) => b.createdAt.getTime() <= b.startAt.getTime() - this.leadMs);
    await Promise.all(wanted.map((b) => this.queue.enqueueDueReminder(b)));
    if (wanted.length) this.logger.log(`Sweeper queued ${wanted.length} due reminder(s)`);
    return wanted.length;
  }

  /** To the business email, or its owners' logins if it has none. */
  private async billing(businessId: string, event: BillingEmailEvent): Promise<void> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: {
        subscription: true,
        memberships: { where: { role: 'OWNER' }, select: { user: { select: { email: true } } } },
      },
    });
    if (!business) return;
    const stillTrue =
      event === 'pro-started'
        ? business.plan === 'PRO'
        : event === 'pro-ended'
          ? business.plan === 'FREE'
          : true;
    if (!stillTrue) return; // the plan changed back before this email went out

    const owners = business.memberships.map((m) => valid(m.user.email));
    const to = [valid(business.email) ?? owners.find(Boolean)].filter(
      (address): address is string => !!address,
    );
    if (to.length === 0) return;

    const now = DateTime.now().setZone(business.timezone);
    const periodEnd = business.subscription?.currentPeriodEnd;
    await this.mail.send({
      from: { name: 'BookEasy', address: this.from },
      to,
      ...renderBillingEmail(event, {
        businessName: business.name,
        monthLabel: now.toFormat('LLLL yyyy'),
        nextMonthStart: now.plus({ months: 1 }).startOf('month').toFormat('d LLLL'),
        onlineBookings: await this.limits.onlineBookings(business.id, business.timezone),
        freeLimits: this.limits.limits('FREE'),
        renewsOn: periodEnd
          ? DateTime.fromJSDate(periodEnd, { zone: business.timezone }).toFormat('d LLLL yyyy')
          : null,
        billingUrl: `${this.webOrigin}/dashboard/billing`,
      }),
    });
  }

  private async toCustomer(
    booking: Booking,
    kind: CustomerEmailKind,
    view: BookingEmailView,
  ): Promise<void> {
    const to = valid(booking.customer.email);
    if (!to) return; // phone-only walk-in
    await this.mail.send({
      from: { name: `${booking.business.name} via BookEasy`, address: this.from },
      to: [to],
      replyTo: valid(booking.business.email) ?? undefined,
      ...renderCustomerEmail(kind, view),
    });
  }

  /** The business's email, plus the staff member the booking is with, if they have one. */
  private async toBusiness(
    booking: Booking,
    kind: BusinessEmailKind,
    view: BookingEmailView,
  ): Promise<void> {
    const staffEmail = booking.staff.isActive ? booking.staff.email : null;
    const to = [...new Set([valid(booking.business.email), valid(staffEmail)])].filter(
      (address): address is string => address !== null,
    );
    if (to.length === 0) return;
    await this.mail.send({
      from: { name: 'BookEasy', address: this.from },
      to,
      replyTo: valid(booking.customer.email) ?? undefined,
      ...renderBusinessEmail(kind, view),
    });
  }

  private async view(booking: Booking): Promise<BookingEmailView> {
    return {
      business: booking.business,
      service: booking.service,
      staffName: booking.staff.displayName,
      customer: booking.customer,
      start: booking.startAt,
      timezone: booking.business.timezone,
      priceMinor: booking.priceMinor,
      currency: booking.business.currency,
      status: booking.status,
      payment: paymentLabel(booking),
      notes: booking.notes,
      manageUrl: await this.links.urlFor(booking),
      dashboardUrl: `${this.webOrigin}/dashboard/bookings`,
    };
  }
}

function valid(address: string | null | undefined): string | null {
  return address && EMAIL.test(address) ? address.toLowerCase() : null;
}
