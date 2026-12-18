import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DateTime } from 'luxon';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  API,
  createBusiness,
  createTestApp,
  newClient,
  registerUser,
  unique,
  type TestUser,
} from './helpers';

const ZONE = 'Asia/Karachi';
/** A week ahead, Karachi time (UTC+5, no DST). */
const DATE = DateTime.now().setZone(ZONE).plus({ days: 7 }).toISODate()!;
const at = (localTime: string, date = DATE) =>
  DateTime.fromISO(`${date}T${localTime}`, { zone: ZONE }).toUTC().toISO()!;

const EVERY_DAY_10_TO_12 = {
  intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '10:00', end: '12:00' })),
};

interface Salon {
  owner: TestUser;
  bid: string;
  slug: string;
  serviceId: string;
  /** The owner's own staff profile first, then Hamza (who has a login). */
  ownerStaffId: string;
  hamzaStaffId: string;
  hamza: TestUser;
}

interface Booking {
  id: string;
  status: string;
  source: string;
  start: string;
  priceMinor: number;
  cancelledAt: string | null;
  staff: { id: string };
  customer: { id: string; email: string | null; phone: string | null };
}

describe('Managing bookings from the dashboard (integration)', () => {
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

  /** Open 10:00–12:00 daily; a 30-minute Rs 800 haircut; the owner and Hamza both do it. */
  async function salon(business: Record<string, unknown> = {}): Promise<Salon> {
    const owner = await registerUser(app, 'Ayesha');
    const { id: bid, slug } = await createBusiness(owner, { minLeadMinutes: 0, ...business });
    const service = await as(owner)
      .post(`/businesses/${bid}/services`, {
        name: 'Haircut',
        durationMinutes: 30,
        priceMinor: 80_000,
      })
      .expect(201);
    const serviceId = service.body.id as string;
    const staff = await as(owner).get(`/businesses/${bid}/staff`).expect(200);
    const ownerStaffId = (staff.body as { id: string }[])[0]!.id;
    await as(owner).put(`/businesses/${bid}/staff/${ownerStaffId}/services`, {
      serviceIds: [serviceId],
    });
    const hamzaRes = await as(owner)
      .post(`/businesses/${bid}/staff`, { displayName: 'Hamza', serviceIds: [serviceId] })
      .expect(201);
    const hamzaStaffId = hamzaRes.body.id as string;
    for (const id of [ownerStaffId, hamzaStaffId]) {
      await as(owner).put(`/businesses/${bid}/staff/${id}/hours`, EVERY_DAY_10_TO_12).expect(200);
    }
    const email = `${unique('hamza')}@example.com`;
    await as(owner)
      .post(`/businesses/${bid}/staff/${hamzaStaffId}/account`, {
        email,
        password: 'temporary-pass',
      })
      .expect(201);
    const client = newClient(app);
    const login = await client
      .post(`${API}/auth/login`)
      .send({ email, password: 'temporary-pass' })
      .expect(200);
    const hamza = { client, token: login.body.accessToken as string, email, password: '' };
    return { owner, bid, slug, serviceId, ownerStaffId, hamzaStaffId, hamza };
  }

  const manual = (s: Salon, user: TestUser, start: string, extra: Record<string, unknown> = {}) =>
    as(user).post(`/businesses/${s.bid}/bookings`, {
      serviceId: s.serviceId,
      staffId: s.ownerStaffId,
      start,
      customer: { name: 'Walk-in Bilal', phone: '0300 1234567' },
      ...extra,
    });

  const publicBook = (s: Salon, start: string, staffId = s.ownerStaffId) =>
    newClient(app)
      .post(`${API}/public/b/${s.slug}/bookings`)
      .send({
        serviceId: s.serviceId,
        staffId,
        start,
        customer: { name: 'Sara', email: `${unique('sara')}@example.com` },
      });

  /** A booking in the past (not possible through the API), written straight to the database. */
  async function pastBooking(
    s: Salon,
    options: {
      daysAgo: number;
      status: 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
      priceMinor?: number;
    },
  ) {
    const customer = await prisma.customer.create({
      data: { businessId: s.bid, name: 'Past', email: `${unique('past')}@example.com` },
    });
    const start = DateTime.now()
      .setZone(ZONE)
      .minus({ days: options.daysAgo })
      .set({ hour: 10, minute: 0, second: 0, millisecond: 0 });
    return prisma.booking.create({
      data: {
        businessId: s.bid,
        staffId: s.ownerStaffId,
        serviceId: s.serviceId,
        customerId: customer.id,
        startAt: start.toJSDate(),
        endAt: start.plus({ minutes: 30 }).toJSDate(),
        blockedUntil: start.plus({ minutes: 30 }).toJSDate(),
        status: options.status,
        cancelledAt: options.status === 'CANCELLED' ? new Date() : null,
        priceMinor: options.priceMinor ?? 80_000,
        manageTokenHash: randomUUID(),
      },
    });
  }

  describe('manual bookings', () => {
    it('books a phone-only walk-in, confirmed, ignoring the minimum notice', async () => {
      // A week's notice required online, so the public page offers nothing tomorrow.
      const tomorrow = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate()!;
      const s = await salon({ minLeadMinutes: 7 * 24 * 60, autoConfirm: false });
      const pub = await newClient(app)
        .get(`${API}/public/b/${s.slug}/availability`)
        .query({ serviceId: s.serviceId, date: tomorrow })
        .expect(200);
      expect(pub.body.slots).toEqual([]);

      const res = await manual(s, s.owner, at('10:00', tomorrow)).expect(201);
      const booking = res.body as Booking;
      expect(booking).toMatchObject({
        status: 'CONFIRMED',
        source: 'DASHBOARD',
        priceMinor: 80_000,
        customer: { email: null, phone: '0300 1234567' },
      });
    });

    it('recognises a returning customer by phone number', async () => {
      const s = await salon();
      const first = (await manual(s, s.owner, at('10:00')).expect(201)).body as Booking;
      const second = (await manual(s, s.owner, at('11:00')).expect(201)).body as Booking;
      expect(second.customer.id).toBe(first.customer.id);
    });

    it('refuses a taken time or a time outside working hours', async () => {
      const s = await salon();
      await manual(s, s.owner, at('10:00')).expect(201);
      await manual(s, s.owner, at('10:15')).expect(409);
      await manual(s, s.owner, at('12:00')).expect(409);
    });

    it('requires a way to reach the customer', async () => {
      const s = await salon();
      const res = await manual(s, s.owner, at('10:00'), { customer: { name: 'Nobody' } }).expect(
        400,
      );
      expect(res.body.issues).toEqual([
        { path: 'customer.phone', message: 'Enter a phone number or an email' },
      ]);
    });
  });

  describe('listing', () => {
    it('filters by time range and status and can sort newest first', async () => {
      const s = await salon();
      await manual(s, s.owner, at('10:00')).expect(201);
      await manual(s, s.owner, at('11:00')).expect(201);
      const past = await pastBooking(s, { daysAgo: 3, status: 'COMPLETED' });

      const upcoming = await as(s.owner)
        .get(`/businesses/${s.bid}/bookings`)
        .query({ from: new Date().toISOString() })
        .expect(200);
      expect((upcoming.body as Booking[]).map((b) => b.start)).toEqual([at('10:00'), at('11:00')]);

      const desc = await as(s.owner).get(`/businesses/${s.bid}/bookings?order=desc`).expect(200);
      expect((desc.body as Booking[]).at(-1)!.id).toBe(past.id);

      const completed = await as(s.owner)
        .get(`/businesses/${s.bid}/bookings?status=COMPLETED`)
        .expect(200);
      expect((completed.body as Booking[]).map((b) => b.id)).toEqual([past.id]);
    });
  });

  describe('status changes', () => {
    it('confirms a pending public booking', async () => {
      const s = await salon({ autoConfirm: false });
      const { body } = await publicBook(s, at('10:00')).expect(201);
      expect(body.status).toBe('PENDING');
      const res = await as(s.owner)
        .patch(`/businesses/${s.bid}/bookings/${body.id as string}/status`, { status: 'CONFIRMED' })
        .expect(200);
      expect(res.body.status).toBe('CONFIRMED');
    });

    it('cancels a booking, records when, and frees the time for someone else', async () => {
      const s = await salon();
      const { body } = await publicBook(s, at('10:00')).expect(201);
      await publicBook(s, at('10:00')).expect(409);

      const res = await as(s.owner)
        .patch(`/businesses/${s.bid}/bookings/${body.id as string}/status`, { status: 'CANCELLED' })
        .expect(200);
      expect(res.body.cancelledAt).toEqual(expect.any(String));
      await publicBook(s, at('10:00')).expect(201);

      // Cancelled is final.
      await as(s.owner)
        .patch(`/businesses/${s.bid}/bookings/${body.id as string}/status`, { status: 'CONFIRMED' })
        .expect(409);
    });

    it('records outcomes only after the appointment has started', async () => {
      const s = await salon();
      const future = (await manual(s, s.owner, at('10:00')).expect(201)).body as Booking;
      const early = await as(s.owner)
        .patch(`/businesses/${s.bid}/bookings/${future.id}/status`, { status: 'NO_SHOW' })
        .expect(409);
      expect(early.body.message).toMatch(/once the appointment has started/);

      const past = await pastBooking(s, { daysAgo: 1, status: 'CONFIRMED' });
      const path = `/businesses/${s.bid}/bookings/${past.id}/status`;
      await as(s.owner).patch(path, { status: 'NO_SHOW' }).expect(200);
      // A mis-click can be corrected.
      await as(s.owner).patch(path, { status: 'COMPLETED' }).expect(200);
    });
  });

  describe('rescheduling', () => {
    it('moves a booking by less than its own length (its old time counts as free)', async () => {
      const s = await salon();
      const booking = (await manual(s, s.owner, at('10:00')).expect(201)).body as Booking;
      const res = await as(s.owner)
        .post(`/businesses/${s.bid}/bookings/${booking.id}/reschedule`, { start: at('10:15') })
        .expect(201);
      expect(res.body.start).toBe(at('10:15'));
      // The old 10:00 slot is bookable again.
      await publicBook(s, at('10:00'), s.hamzaStaffId).expect(201);
    });

    it('can hand a booking to another staff member', async () => {
      const s = await salon();
      const booking = (await manual(s, s.owner, at('10:00')).expect(201)).body as Booking;
      const res = await as(s.owner)
        .post(`/businesses/${s.bid}/bookings/${booking.id}/reschedule`, {
          start: at('10:00'),
          staffId: s.hamzaStaffId,
        })
        .expect(201);
      expect(res.body.staff.id).toBe(s.hamzaStaffId);
    });

    it('refuses a taken time and bookings that are cancelled or over', async () => {
      const s = await salon();
      const a = (await manual(s, s.owner, at('10:00')).expect(201)).body as Booking;
      await manual(s, s.owner, at('11:00')).expect(201);
      await as(s.owner)
        .post(`/businesses/${s.bid}/bookings/${a.id}/reschedule`, { start: at('11:00') })
        .expect(409);

      const past = await pastBooking(s, { daysAgo: 1, status: 'COMPLETED' });
      await as(s.owner)
        .post(`/businesses/${s.bid}/bookings/${past.id}/reschedule`, { start: at('10:30') })
        .expect(409);
    });
  });

  describe('roles and tenants', () => {
    it('shows staff only their own bookings', async () => {
      const s = await salon();
      const ownersBooking = (await manual(s, s.owner, at('10:00')).expect(201)).body as Booking;
      const hamzasBooking = (
        await manual(s, s.owner, at('10:00'), { staffId: s.hamzaStaffId }).expect(201)
      ).body as Booking;

      const list = await as(s.hamza).get(`/businesses/${s.bid}/bookings`).expect(200);
      expect((list.body as Booking[]).map((b) => b.id)).toEqual([hamzasBooking.id]);
      await as(s.hamza).get(`/businesses/${s.bid}/bookings/${ownersBooking.id}`).expect(404);
      await as(s.hamza)
        .patch(`/businesses/${s.bid}/bookings/${ownersBooking.id}/status`, { status: 'CANCELLED' })
        .expect(404);
      await as(s.hamza)
        .patch(`/businesses/${s.bid}/bookings/${hamzasBooking.id}/status`, { status: 'CANCELLED' })
        .expect(200);
    });

    it('lets staff book only for themselves, and hides stats from them', async () => {
      const s = await salon();
      await manual(s, s.hamza, at('10:00')).expect(403);
      const own = await manual(s, s.hamza, at('10:00'), { staffId: undefined }).expect(201);
      expect(own.body.staff.id).toBe(s.hamzaStaffId);
      await as(s.hamza).get(`/businesses/${s.bid}/stats`).expect(403);
    });

    it("hides another business's bookings", async () => {
      const s = await salon();
      const booking = (await manual(s, s.owner, at('10:00')).expect(201)).body as Booking;
      const other = await registerUser(app);
      const { id: otherBid } = await createBusiness(other);
      await as(other).get(`/businesses/${s.bid}/bookings`).expect(404);
      await as(other).get(`/businesses/${otherBid}/bookings/${booking.id}`).expect(404);
    });
  });

  describe('stats', () => {
    it('counts per week in the business time zone with explainable definitions', async () => {
      const s = await salon();
      await pastBooking(s, { daysAgo: 7, status: 'COMPLETED', priceMinor: 100_000 });
      await pastBooking(s, { daysAgo: 8, status: 'COMPLETED', priceMinor: 100_000 });
      await pastBooking(s, { daysAgo: 9, status: 'NO_SHOW', priceMinor: 100_000 });
      await pastBooking(s, { daysAgo: 10, status: 'CANCELLED', priceMinor: 100_000 });
      // Today, confirmed, Rs 800: expected revenue in the current week.
      const todays = await pastBooking(s, { daysAgo: 0, status: 'CONFIRMED' });
      // Next week: outside the weekly chart (it ends with this week) but counted as upcoming.
      await manual(s, s.owner, at('10:00')).expect(201);

      // A later price rise doesn't rewrite history: bookings keep the price they were made at.
      await as(s.owner)
        .patch(`/businesses/${s.bid}/services/${s.serviceId}`, { priceMinor: 150_000 })
        .expect(200);

      const res = await as(s.owner).get(`/businesses/${s.bid}/stats?weeks=4`).expect(200);
      expect(res.body.weeks).toHaveLength(4);
      expect(res.body.totals).toEqual({
        bookings: 4, // cancellations excluded
        completed: 2,
        noShows: 1,
        cancelled: 1,
        noShowRate: 1 / 3,
        revenueMinor: 280_000, // 2 completed + today's; no-show and cancellation excluded
        collectedMinor: 0, // nobody recorded a payment
      });
      expect(res.body.today).toBe(1);
      expect(res.body.upcoming).toBe(todays.startAt > new Date() ? 2 : 1);
      expect(res.body.pending).toBe(0);
      expect(res.body.currency).toBe('PKR');
    });
  });
});
