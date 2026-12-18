import './billing-env';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DateTime } from 'luxon';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  API,
  createBusiness,
  createTestApp,
  newClient,
  registerUser,
  sentTo,
  stripe,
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
  staffId: string;
}

describe('Billing and plan limits (integration)', () => {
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

  async function salon(): Promise<Salon> {
    const owner = await registerUser(app, 'Ayesha Khan');
    const { id: bid, slug } = await createBusiness(owner, {
      minLeadMinutes: 0,
      email: `${unique('salon')}@example.com`,
    });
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
    return { owner, bid, slug, serviceId: service.body.id as string, staffId };
  }

  const book = (s: Salon, start: string) =>
    newClient(app)
      .post(`${API}/public/b/${s.slug}/bookings`)
      .send({
        serviceId: s.serviceId,
        start,
        customer: { name: 'Bilal Ahmed', email: `${unique('customer')}@example.com` },
      });

  const webhook = (type: string, object: object, id?: string) => {
    const { body, signature } = stripe.signedEvent(type, object, id);
    return newClient(app)
      .post(`${API}/webhooks/stripe`)
      .set('content-type', 'application/json')
      .set('stripe-signature', signature)
      .send(body);
  };

  /** Checkout, then Stripe's "checkout.session.completed": the business is on Pro. */
  async function upgrade(s: Salon) {
    await as(s.owner).post(`/businesses/${s.bid}/billing/checkout`).expect(200);
    const row = await prisma.subscription.findUniqueOrThrow({ where: { businessId: s.bid } });
    const sub = stripe.setSubscription(row.stripeCustomerId, s.bid);
    await webhook('checkout.session.completed', {
      id: unique('cs'),
      object: 'checkout.session',
      mode: 'subscription',
      subscription: sub.id,
      customer: row.stripeCustomerId,
      client_reference_id: s.bid,
    }).expect(200);
    return { customer: row.stripeCustomerId, sub };
  }

  it('shows the owner their plan, limits, usage and the Pro price; staff get nothing', async () => {
    const s = await salon();
    const res = await as(s.owner).get(`/businesses/${s.bid}/billing`).expect(200);
    expect(res.body).toMatchObject({
      plan: 'FREE',
      enabled: true,
      sandbox: false,
      limits: { maxStaff: 2, maxOnlineBookingsPerMonth: 2 },
      usage: { onlineBookings: 0, activeStaff: 1 },
      subscription: null,
      proPrice: { amountMinor: 1500, currency: 'USD', interval: 'month' },
    });

    // A staff login in the same business sees nothing about billing.
    const staff = await as(s.owner)
      .post(`/businesses/${s.bid}/staff`, { displayName: 'Usman' })
      .expect(201);
    const email = `${unique('usman')}@example.com`;
    await as(s.owner)
      .post(`/businesses/${s.bid}/staff/${staff.body.id}/account`, {
        email,
        password: 'temporary-password-1',
      })
      .expect(201);
    const login = await newClient(app)
      .post(`${API}/auth/login`)
      .send({ email, password: 'temporary-password-1' })
      .expect(200);
    await newClient(app)
      .get(`${API}/businesses/${s.bid}/billing`)
      .auth(login.body.accessToken as string, { type: 'bearer' })
      .expect(403);
  });

  it('upgrades through checkout and the webhook, once, and emails the owner', async () => {
    const s = await salon();
    const before = stripe.calls.customersCreate;
    const first = await as(s.owner).post(`/businesses/${s.bid}/billing/checkout`).expect(200);
    await as(s.owner).post(`/businesses/${s.bid}/billing/checkout`).expect(200);
    expect(first.body.url).toMatch(/^https:\/\/pay\.test\/checkout\//);
    expect(stripe.calls.customersCreate).toBe(before + 1); // one Stripe customer per business
    expect(stripe.calls.sessionsCreate.at(-1)).toMatchObject({
      mode: 'subscription',
      client_reference_id: s.bid,
      line_items: [{ price: 'price_integration_pro', quantity: 1 }],
      subscription_data: { metadata: { businessId: s.bid } },
    });

    const row = await prisma.subscription.findUniqueOrThrow({ where: { businessId: s.bid } });
    const sub = stripe.setSubscription(row.stripeCustomerId, s.bid);
    const event = unique('evt');
    const completed = {
      id: unique('cs'),
      object: 'checkout.session',
      mode: 'subscription',
      subscription: sub.id,
      customer: row.stripeCustomerId,
      client_reference_id: s.bid,
    };
    await webhook('checkout.session.completed', completed, event).expect(200);
    // Stripe delivers at least once: the same event again changes nothing.
    await webhook('checkout.session.completed', completed, event).expect(200);

    const billing = await as(s.owner).get(`/businesses/${s.bid}/billing`).expect(200);
    expect(billing.body).toMatchObject({
      plan: 'PRO',
      limits: { maxStaff: null, maxOnlineBookingsPerMonth: null },
      subscription: { status: 'active', cancelAtPeriodEnd: false },
    });
    const owner = (await prisma.business.findUniqueOrThrow({ where: { id: s.bid } })).email!;
    await waitForEmail((m) => m.to.includes(owner) && /is now on BookEasy Pro/.test(m.subject));
    expect(sentTo(owner).filter((m) => /is now on BookEasy Pro/.test(m.subject))).toHaveLength(1);

    await as(s.owner)
      .post(`/businesses/${s.bid}/billing/checkout`)
      .expect(409)
      .expect((r) => expect(r.body.message).toMatch(/already on Pro/));
    const portal = await as(s.owner).post(`/businesses/${s.bid}/billing/portal`).expect(200);
    expect(portal.body.url).toBe(`https://pay.test/portal/${row.stripeCustomerId}`);
  });

  it('refuses webhooks without a valid signature', async () => {
    await newClient(app)
      .post(`${API}/webhooks/stripe`)
      .set('content-type', 'application/json')
      .set('stripe-signature', 't=1,v1=forged')
      .send(JSON.stringify({ id: 'evt_forged', type: 'customer.subscription.updated' }))
      .expect(400);
  });

  it('follows cancellation: Pro until the period ends, then Free, with an email', async () => {
    const s = await salon();
    const { customer, sub } = await upgrade(s);

    stripe.setSubscription(customer, s.bid, { id: sub.id, cancel_at_period_end: true });
    await webhook('customer.subscription.updated', { id: sub.id }).expect(200);
    let billing = await as(s.owner).get(`/businesses/${s.bid}/billing`).expect(200);
    expect(billing.body).toMatchObject({ plan: 'PRO', subscription: { cancelAtPeriodEnd: true } });

    stripe.setSubscription(customer, s.bid, { id: sub.id, status: 'canceled' });
    await webhook('customer.subscription.deleted', { id: sub.id }).expect(200);
    billing = await as(s.owner).get(`/businesses/${s.bid}/billing`).expect(200);
    expect(billing.body).toMatchObject({ plan: 'FREE', subscription: { status: 'canceled' } });
    const owner = (await prisma.business.findUniqueOrThrow({ where: { id: s.bid } })).email!;
    await waitForEmail((m) => m.to.includes(owner) && /back on the Free plan/.test(m.subject));
  });

  it('keeps Pro while a renewal is past due, and emails about the failed payment', async () => {
    const s = await salon();
    const { customer, sub } = await upgrade(s);
    stripe.setSubscription(customer, s.bid, { id: sub.id, status: 'past_due' });
    await webhook('customer.subscription.updated', { id: sub.id }).expect(200);
    await webhook('invoice.payment_failed', {
      id: unique('in'),
      object: 'invoice',
      customer,
    }).expect(200);

    const billing = await as(s.owner).get(`/businesses/${s.bid}/billing`).expect(200);
    expect(billing.body).toMatchObject({ plan: 'PRO', subscription: { status: 'past_due' } });
    const owner = (await prisma.business.findUniqueOrThrow({ where: { id: s.bid } })).email!;
    await waitForEmail((m) => m.to.includes(owner) && /payment didn't go through/.test(m.subject));
  });

  it('picks up a paid subscription on refresh, even if the webhook never came', async () => {
    const s = await salon();
    await as(s.owner).post(`/businesses/${s.bid}/billing/checkout`).expect(200);
    const row = await prisma.subscription.findUniqueOrThrow({ where: { businessId: s.bid } });
    stripe.setSubscription(row.stripeCustomerId, s.bid);

    const res = await as(s.owner).post(`/businesses/${s.bid}/billing/refresh`).expect(200);
    expect(res.body.plan).toBe('PRO');
  });

  it('turns customers away at the Free limit, tells the owner once, and never limits the dashboard', async () => {
    const s = await salon();
    await book(s, at('10:00')).expect(201);
    await book(s, at('10:30')).expect(201);
    const refused = await book(s, at('11:00')).expect(403);
    expect(refused.body.message).toMatch(/isn't taking more online bookings this month/);
    await book(s, at('11:30')).expect(403);

    const page = await newClient(app).get(`${API}/public/b/${s.slug}`).expect(200);
    expect(page.body.acceptingOnlineBookings).toBe(false);
    const usage = await as(s.owner).get(`/businesses/${s.bid}/billing`).expect(200);
    expect(usage.body.usage.onlineBookings).toBe(2);

    const owner = (await prisma.business.findUniqueOrThrow({ where: { id: s.bid } })).email!;
    await waitForEmail((m) => m.to.includes(owner) && /couldn't book online/.test(m.subject));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentTo(owner).filter((m) => /couldn't book online/.test(m.subject))).toHaveLength(1);

    // The owner can still add bookings themselves (a walk-in, a phone call).
    await as(s.owner)
      .post(`/businesses/${s.bid}/bookings`, {
        serviceId: s.serviceId,
        staffId: s.staffId,
        start: at('11:00'),
        customer: { name: 'Walk-in', phone: '0300 1234567' },
      })
      .expect(201);

    // Pro lifts the limit straight away.
    await upgrade(s);
    await book(s, at('11:30')).expect(201);
  });

  it('counts only bookings that were made: a lost race does not use the allowance', async () => {
    const s = await salon();
    const results = await Promise.all([book(s, at('10:00')), book(s, at('10:00'))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const usage = await as(s.owner).get(`/businesses/${s.bid}/billing`).expect(200);
    expect(usage.body.usage.onlineBookings).toBe(1);
  });

  it('limits staff on Free and lifts the limit on Pro', async () => {
    const s = await salon();
    await as(s.owner).post(`/businesses/${s.bid}/staff`, { displayName: 'Usman' }).expect(201);
    const refused = await as(s.owner)
      .post(`/businesses/${s.bid}/staff`, { displayName: 'Hamza' })
      .expect(403);
    expect(refused.body.message).toMatch(/Free plan includes 2 staff members/);

    await upgrade(s);
    await as(s.owner).post(`/businesses/${s.bid}/staff`, { displayName: 'Hamza' }).expect(201);
  });
});
