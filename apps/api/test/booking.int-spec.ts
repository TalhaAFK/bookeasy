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

/** A date a week ahead in Karachi (UTC+5, no DST): 10:00 local = 05:00Z. */
const DATE = DateTime.now().setZone('Asia/Karachi').plus({ days: 7 }).toISODate()!;
const at = (localTime: string) =>
  DateTime.fromISO(`${DATE}T${localTime}`, { zone: 'Asia/Karachi' }).toUTC().toISO()!;

const EVERY_DAY_10_TO_12 = {
  intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '10:00', end: '12:00' })),
};

interface Salon {
  owner: TestUser;
  businessId: string;
  slug: string;
  serviceId: string;
  /** The owner's own staff profile first, then any extra staff, in creation order. */
  staffIds: string[];
}

describe('Public booking (integration)', () => {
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
    delete: (path: string) =>
      user.client.delete(`${API}${path}`).auth(user.token, { type: 'bearer' }),
  });

  /** A business open 10:00–12:00 every day, a 30-minute service, and `extraStaff` more people. */
  async function salon(
    options: { extraStaff?: number; business?: Record<string, unknown> } = {},
  ): Promise<Salon> {
    const owner = await registerUser(app, 'Ayesha');
    const business = await createBusiness(owner, { minLeadMinutes: 0, ...options.business });
    const bid = business.id;
    const service = await as(owner)
      .post(`/businesses/${bid}/services`, {
        name: 'Haircut',
        durationMinutes: 30,
        priceMinor: 80_000,
      })
      .expect(201);
    const serviceId = service.body.id as string;

    const staff = await as(owner).get(`/businesses/${bid}/staff`).expect(200);
    const staffIds = [(staff.body as { id: string }[])[0]!.id];
    await as(owner)
      .put(`/businesses/${bid}/staff/${staffIds[0]}/services`, { serviceIds: [serviceId] })
      .expect(200);
    for (let i = 0; i < (options.extraStaff ?? 0); i++) {
      const extra = await as(owner)
        .post(`/businesses/${bid}/staff`, { displayName: `Zara ${i}`, serviceIds: [serviceId] })
        .expect(201);
      staffIds.push(extra.body.id as string);
    }
    for (const id of staffIds) {
      await as(owner).put(`/businesses/${bid}/staff/${id}/hours`, EVERY_DAY_10_TO_12).expect(200);
    }
    return { owner, businessId: bid, slug: business.slug, serviceId, staffIds };
  }

  const pub = (path: string) => newClient(app).get(`${API}/public/b${path}`);

  const book = (s: Salon, start: string, extra: Record<string, unknown> = {}) =>
    newClient(app)
      .post(`${API}/public/b/${s.slug}/bookings`)
      .send({
        serviceId: s.serviceId,
        start,
        customer: { name: 'Bilal Ahmed', email: `${unique('customer')}@example.com` },
        ...extra,
      });

  const availableTimes = async (s: Salon, staffId?: string) => {
    const query = { serviceId: s.serviceId, date: DATE, ...(staffId ? { staffId } : {}) };
    const res = await pub(`/${s.slug}/availability`).query(query).expect(200);
    return (res.body.slots as { start: string; staffIds: string[] }[]).map((slot) => ({
      time: DateTime.fromISO(slot.start, { zone: 'Asia/Karachi' }).toFormat('HH:mm'),
      staffIds: slot.staffIds,
    }));
  };

  it('lists only opted-in businesses that can take bookings, and searches them', async () => {
    const name = unique('Directory Salon');
    const listed = await salon({ business: { name, listed: true } });
    await salon({ business: { name: `${name} hidden` } }); // not opted in
    const owner = await registerUser(app);
    await createBusiness(owner, { name: `${name} empty`, listed: true }); // nothing to book

    const all = await newClient(app).get(`${API}/public/businesses`).query({ q: name }).expect(200);
    expect(all.body).toEqual([{ name, slug: listed.slug, address: null, services: ['Haircut'] }]);

    const byService = await newClient(app)
      .get(`${API}/public/businesses`)
      .query({ q: 'haircut' })
      .expect(200);
    expect((byService.body as { slug: string }[]).map((b) => b.slug)).toContain(listed.slug);
    await newClient(app)
      .get(`${API}/public/businesses`)
      .query({ q: 'x'.repeat(101) })
      .expect(400);
  });

  it('returns 404 for an unknown booking page', async () => {
    await pub('/no-such-business').expect(404);
    await pub('/no-such-business/availability')
      .query({ serviceId: '01a260f0-e5f1-719a-bae4-1fdad3b83700', date: DATE })
      .expect(404);
  });

  it('shows bookable services and staff, without private details', async () => {
    const s = await salon();
    const res = await pub(`/${s.slug}`).expect(200);
    expect(res.body).toMatchObject({
      slug: s.slug,
      timezone: 'Asia/Karachi',
      services: [{ id: s.serviceId, name: 'Haircut', durationMinutes: 30, priceMinor: 80_000 }],
      staff: [{ id: s.staffIds[0], displayName: 'Ayesha', serviceIds: [s.serviceId] }],
    });
    expect(JSON.stringify(res.body)).not.toContain('@');
  });

  it('offers slots from working hours and removes them once booked', async () => {
    const s = await salon();
    expect((await availableTimes(s)).map((x) => x.time)).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
    ]);

    const res = await book(s, at('10:00')).expect(201);
    expect(res.body).toMatchObject({
      status: 'CONFIRMED',
      start: new Date(at('10:00')).toISOString(),
      end: new Date(at('10:30')).toISOString(),
      staff: { displayName: 'Ayesha' },
      service: { name: 'Haircut', priceMinor: 80_000, currency: 'PKR' },
    });
    expect(res.body.manageToken).toEqual(expect.any(String));

    // 10:00 and 10:15 would overlap the 10:00–10:30 booking; 10:30 touches it, which is fine.
    expect((await availableTimes(s)).map((x) => x.time)).toEqual([
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
    ]);
  });

  it('stores only a hash of the manage token', async () => {
    const s = await salon();
    const res = await book(s, at('10:00')).expect(201);
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: res.body.id as string } });
    expect(row.manageTokenHash).not.toEqual(res.body.manageToken);
    expect(row.manageTokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a slot that was just taken', async () => {
    const s = await salon();
    await book(s, at('10:00')).expect(201);
    const res = await book(s, at('10:00')).expect(409);
    expect(res.body.message).toMatch(/no longer available/);
  });

  it('lets exactly one of many simultaneous requests win the same slot', async () => {
    const s = await salon();
    const email = `${unique('racer')}@example.com`; // same customer clicking from 10 tabs
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        book(s, at('11:00'), {
          staffId: s.staffIds[0],
          customer: { name: 'Racer', email },
        }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409, 409, 409, 409, 409, 409]);
    const rows = await prisma.booking.count({
      where: {
        staffId: s.staffIds[0],
        startAt: new Date(at('11:00')),
        status: { not: 'CANCELLED' },
      },
    });
    expect(rows).toBe(1);
  });

  it('gives "any staff" bookings to the least busy free person', async () => {
    const s = await salon({ extraStaff: 1 });
    const [ayesha, zara] = s.staffIds;

    await book(s, at('10:00'), { staffId: ayesha }).expect(201);
    // Ayesha has one booking today, Zara none: "any" at 10:30 goes to Zara.
    const res = await book(s, at('10:30')).expect(201);
    expect(res.body.staff.displayName).toBe('Zara 0');

    const slots = await availableTimes(s);
    expect(slots.find((x) => x.time === '10:00')?.staffIds).toEqual([zara]);
    expect(slots.find((x) => x.time === '10:30')?.staffIds).toEqual([ayesha]);
  });

  it('creates PENDING bookings when the business confirms manually', async () => {
    const s = await salon({ business: { autoConfirm: false } });
    const res = await book(s, at('10:00')).expect(201);
    expect(res.body.status).toBe('PENDING');
    // A pending booking still holds the slot.
    await book(s, at('10:00')).expect(409);
  });

  it('only accepts starts the slot engine offers', async () => {
    const s = await salon();
    await book(s, at('10:05')).expect(409); // off the 15-minute grid
    await book(s, at('12:00')).expect(409); // after closing
    await book(s, at('11:45')).expect(409); // would run past closing
  });

  it('rejects services that are inactive or belong to another business', async () => {
    const s = await salon();
    const other = await salon();
    await book(s, at('10:00'), { serviceId: other.serviceId }).expect(404);

    await as(s.owner).delete(`/businesses/${s.businessId}/services/${s.serviceId}`).expect(204);
    await book(s, at('10:00')).expect(404);
    const page = await pub(`/${s.slug}`).expect(200);
    expect(page.body.services).toEqual([]);
  });

  it('validates the request body', async () => {
    const s = await salon();
    const res = await book(s, `${DATE}T10:00:00`).expect(400); // no offset
    expect(res.body.issues).toEqual([expect.objectContaining({ path: 'start' })]);
    await book(s, at('10:00'), { customer: { name: 'B', email: 'not-an-email' } }).expect(400);
  });
});
