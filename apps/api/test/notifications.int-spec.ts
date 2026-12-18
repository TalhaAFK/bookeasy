import type { NestExpressApplication } from '@nestjs/platform-express';
import { DateTime } from 'luxon';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  API,
  createBusiness,
  createTestApp,
  newClient,
  outbox,
  registerUser,
  sentTo,
  unique,
  waitForEmail,
  type TestUser,
} from './helpers';

const ZONE = 'Asia/Karachi';
const DATE = DateTime.now().setZone(ZONE).plus({ days: 7 }).toISODate()!;
const at = (localTime: string) =>
  DateTime.fromISO(`${DATE}T${localTime}`, { zone: ZONE }).toUTC().toISO()!;
const EVERY_DAY_10_TO_12 = {
  intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '10:00', end: '12:00' })),
};

interface Salon {
  owner: TestUser;
  bid: string;
  slug: string;
  serviceId: string;
}

describe('Booking emails (integration)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  const as = (user: TestUser) => ({
    get: (path: string) => user.client.get(`${API}${path}`).auth(user.token, { type: 'bearer' }),
    post: (path: string, body?: object) =>
      user.client.post(`${API}${path}`).auth(user.token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      user.client.put(`${API}${path}`).auth(user.token, { type: 'bearer' }).send(body),
    patch: (path: string, body: object) =>
      user.client.patch(`${API}${path}`).auth(user.token, { type: 'bearer' }).send(body),
  });

  async function salon(business: Record<string, unknown> = {}): Promise<Salon> {
    const owner = await registerUser(app, 'Ayesha Khan');
    const { id: bid, slug } = await createBusiness(owner, { minLeadMinutes: 0, ...business });
    const service = await as(owner)
      .post(`/businesses/${bid}/services`, {
        name: 'Haircut',
        durationMinutes: 30,
        priceMinor: 80_000,
      })
      .expect(201);
    const staff = await as(owner).get(`/businesses/${bid}/staff`).expect(200);
    const staffId = (staff.body as { id: string }[])[0]!.id;
    await as(owner)
      .put(`/businesses/${bid}/staff/${staffId}/services`, { serviceIds: [service.body.id] })
      .expect(200);
    await as(owner)
      .put(`/businesses/${bid}/staff/${staffId}/hours`, EVERY_DAY_10_TO_12)
      .expect(200);
    return { owner, bid, slug, serviceId: service.body.id as string };
  }

  async function book(s: Salon, start = at('10:00')) {
    const email = `${unique('customer')}@example.com`;
    const res = await newClient(app)
      .post(`${API}/public/b/${s.slug}/bookings`)
      .send({ serviceId: s.serviceId, start, customer: { name: 'Bilal Ahmed', email } })
      .expect(201);
    return { email, id: res.body.id as string, token: res.body.manageToken as string };
  }

  const manage = (token: string) => ({
    get: () => newClient(app).get(`${API}/public/bookings/${token}`),
    cancel: () => newClient(app).post(`${API}/public/bookings/${token}/cancel`),
  });

  it('emails the customer a confirmation with their manage link, and tells the business', async () => {
    const s = await salon({ name: 'Glow Salon' });
    const { email, token } = await book(s);

    const confirmation = await waitForEmail((m) => m.to.includes(email));
    expect(confirmation.subject).toMatch(/^Booking confirmed: Haircut/);
    expect(confirmation.from).toEqual({
      name: 'Glow Salon via BookEasy',
      address: 'bookings@bookeasy.local',
    });
    // Replies go to the business, which defaults to the owner's login email.
    expect(confirmation.replyTo).toBe(s.owner.email);
    expect(confirmation.text).toContain(`http://localhost:3000/booking/${token}`);
    expect(confirmation.html).toContain('10:00 AM');

    // The owner is both the business email and the staff member: one email, not two.
    const notice = await waitForEmail((m) => m.to.includes(s.owner.email));
    expect(notice.to).toEqual([s.owner.email]);
    expect(notice.subject).toMatch(/^New booking: Bilal Ahmed/);
    expect(notice.replyTo).toBe(email);
  });

  it('asks the business to confirm a pending booking, then tells the customer', async () => {
    const s = await salon({ autoConfirm: false });
    const { email, id } = await book(s);
    expect((await waitForEmail((m) => m.to.includes(email))).subject).toMatch(
      /^Booking request received/,
    );
    expect((await waitForEmail((m) => m.to.includes(s.owner.email))).subject).toMatch(
      /^New booking request/,
    );

    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${id}/status`, { status: 'CONFIRMED' })
      .expect(200);
    await waitForEmail((m) => m.to.includes(email) && /confirmed your booking/.test(m.subject));
  });

  it('lets the customer view and cancel through the link, and tells both sides', async () => {
    const s = await salon();
    const { email, token } = await book(s);

    const view = await manage(token).get().expect(200);
    expect(view.body).toMatchObject({
      status: 'CONFIRMED',
      canCancel: true,
      service: { name: 'Haircut', priceMinor: 80_000, currency: 'PKR' },
      business: { slug: s.slug },
      customer: { name: 'Bilal Ahmed' },
    });
    expect(JSON.stringify(view.body)).not.toContain('@'); // no emails on a public page

    const cancelled = await manage(token).cancel().expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', canCancel: false });
    await manage(token).cancel().expect(200); // a second click is harmless

    await waitForEmail((m) => m.to.includes(email) && /^You cancelled/.test(m.subject));
    await waitForEmail(
      (m) => m.to.includes(s.owner.email) && /^Cancelled by customer/.test(m.subject),
    );
    // The time can be booked again.
    await book(s);
  });

  it('rejects links that were never issued', async () => {
    await manage('not-a-real-token-but-long-enough-0123456789').get().expect(404);
    await manage('short').cancel().expect(404);
  });

  it('tells the customer when the business cancels or moves their booking', async () => {
    const s = await salon();
    const moved = await book(s, at('10:00'));
    await as(s.owner)
      .post(`/businesses/${s.bid}/bookings/${moved.id}/reschedule`, { start: at('11:00') })
      .expect(201);
    const email = await waitForEmail(
      (m) => m.to.includes(moved.email) && /has moved/.test(m.subject),
    );
    expect(email.html).toContain('11:00 AM');

    const cancelled = await book(s, at('10:00'));
    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${cancelled.id}/status`, { status: 'CANCELLED' })
      .expect(200);
    await waitForEmail(
      (m) => m.to.includes(cancelled.email) && /^Booking cancelled/.test(m.subject),
    );
    // The business made both changes, so it isn't emailed about them.
    expect(sentTo(s.owner.email).map((m) => m.subject)).toEqual([
      expect.stringMatching(/^New booking/),
      expect.stringMatching(/^New booking/),
    ]);
  });

  it('confirms bookings the business adds, only when there is an email to send to', async () => {
    const s = await salon();
    const email = `${unique('walkin')}@example.com`;
    await as(s.owner)
      .post(`/businesses/${s.bid}/bookings`, {
        serviceId: s.serviceId,
        start: at('10:00'),
        customer: { name: 'Hira Shah', email },
      })
      .expect(201);
    await as(s.owner)
      .post(`/businesses/${s.bid}/bookings`, {
        serviceId: s.serviceId,
        start: at('11:00'),
        customer: { name: 'Rashid', phone: '+92 321 5550000' },
      })
      .expect(201);
    await waitForEmail((m) => m.to.includes(email) && /^Booking confirmed/.test(m.subject));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentTo(s.owner.email)).toEqual([]);
  });

  describe('reminders', () => {
    /** A booking made two days ago for `hoursAhead` from now, straight in the database. */
    async function existingBooking(s: Salon, hoursAhead: number, createdDaysAgo = 2) {
      const staff = await prisma.staffMember.findFirstOrThrow({ where: { businessId: s.bid } });
      const email = `${unique('reminded')}@example.com`;
      const customer = await prisma.customer.create({
        data: { businessId: s.bid, name: 'Sana Malik', email },
      });
      const startAt = new Date(Date.now() + hoursAhead * 3600_000);
      const booking = await prisma.booking.create({
        data: {
          businessId: s.bid,
          staffId: staff.id,
          serviceId: s.serviceId,
          customerId: customer.id,
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          blockedUntil: new Date(startAt.getTime() + 30 * 60_000),
          status: 'CONFIRMED',
          priceMinor: 80_000,
          manageTokenHash: unique('legacy-hash'),
          createdAt: new Date(Date.now() - createdDaysAgo * 24 * 3600_000),
        },
      });
      return { booking, email };
    }

    it('sends one reminder for a booking due within 24 hours, with a working link', async () => {
      const s = await salon();
      const { booking, email } = await existingBooking(s, 3);
      const notifications = app.get(NotificationsService);

      expect(await notifications.sweep(new Date(), s.bid)).toBe(1);
      const reminder = await waitForEmail((m) => m.to.includes(email));
      expect(reminder.subject).toMatch(/^Reminder: Haircut/);

      // The link works even for a booking made before links were derived (its hash is fixed up).
      const token = /\/booking\/([\w-]+)/.exec(reminder.text)![1]!;
      await manage(token).get().expect(200);

      // Sweeping again doesn't send it twice.
      await notifications.sweep(new Date(), s.bid);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(sentTo(email)).toHaveLength(1);
      expect(
        (await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).reminderSentAt,
      ).not.toBeNull();
    });

    it('skips cancelled bookings, later ones, and ones booked less than 24 hours ahead', async () => {
      const s = await salon();
      const cancelled = await existingBooking(s, 3);
      await prisma.booking.update({
        where: { id: cancelled.booking.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      const later = await existingBooking(s, 30);
      const lastMinute = await existingBooking(s, 5, 0);

      await app.get(NotificationsService).sweep(new Date(), s.bid);
      await new Promise((resolve) => setTimeout(resolve, 300));
      for (const { email } of [cancelled, later, lastMinute]) expect(sentTo(email)).toEqual([]);
    });
  });

  afterEach(() => {
    // Keep the outbox small; every test uses its own unique addresses anyway.
    if (outbox.sent.length > 500) outbox.sent.length = 0;
  });
});
