import type { NestExpressApplication } from '@nestjs/platform-express';
import type { BookingDto } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import { CustomerPayments } from '../src/billing/customer-payments.service';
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
const EVERY_DAY_10_TO_13 = {
  intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '10:00', end: '13:00' })),
};

interface Salon {
  owner: TestUser;
  bid: string;
  slug: string;
  serviceId: string;
  staffId: string;
  accountId: string | null;
}

describe('Customer payments (integration)', () => {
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

  const webhook = (type: string, object: object, id?: string) => {
    const { body, signature } = stripe.signedEvent(type, object, id);
    return newClient(app)
      .post(`${API}/webhooks/stripe`)
      .set('content-type', 'application/json')
      .set('stripe-signature', signature)
      .send(body);
  };

  /** A salon with one 30-minute service; `payments` connects a payment account and sets the mode. */
  async function salon(payments?: 'OPTIONAL' | 'REQUIRED'): Promise<Salon> {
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
      .put(`/businesses/${bid}/staff/${staffId}/hours`, EVERY_DAY_10_TO_13)
      .expect(200);
    const s: Salon = {
      owner,
      bid,
      slug,
      serviceId: service.body.id as string,
      staffId,
      accountId: null,
    };
    if (payments) {
      s.accountId = await connect(s);
      await as(owner).patch(`/businesses/${bid}`, { onlinePayments: payments }).expect(200);
    }
    return s;
  }

  /** Onboarding: create the account, finish it at the provider, come back. */
  async function connect(s: Salon): Promise<string> {
    const res = await as(s.owner).post(`/businesses/${s.bid}/payments/connect`).expect(200);
    expect(res.body.url).toMatch(/^https:\/\/pay\.test\/connect\/acct_/);
    const row = await prisma.business.findUniqueOrThrow({ where: { id: s.bid } });
    stripe.setAccountReady(row.stripeAccountId!, true);
    const refreshed = await as(s.owner).post(`/businesses/${s.bid}/payments/refresh`).expect(200);
    expect(refreshed.body).toEqual({ available: true, status: 'ACTIVE' });
    return row.stripeAccountId!;
  }

  const book = (s: Salon, start: string, paymentMethod?: 'ONLINE' | 'AT_VISIT', email?: string) =>
    newClient(app)
      .post(`${API}/public/b/${s.slug}/bookings`)
      .send({
        serviceId: s.serviceId,
        start,
        customer: { name: 'Bilal Ahmed', email: email ?? `${unique('customer')}@example.com` },
        ...(paymentMethod ? { paymentMethod } : {}),
      });

  const sessionIdOf = (checkoutUrl: string) => checkoutUrl.split('/').at(-1)!;

  /** The customer pays on the checkout page and the provider tells us. */
  async function pay(checkoutUrl: string) {
    const session = stripe.completePayment(sessionIdOf(checkoutUrl));
    await webhook('checkout.session.completed', session).expect(200);
    return session;
  }

  const bookingOf = (s: Salon, id: string) =>
    as(s.owner)
      .get(`/businesses/${s.bid}/bookings/${id}`)
      .expect(200)
      .then((r) => r.body as BookingDto);

  it('needs an active payment account before card payments can be turned on', async () => {
    const s = await salon();
    const business = await as(s.owner).get(`/businesses/${s.bid}`).expect(200);
    expect(business.body).toMatchObject({
      onlinePayments: 'OFF',
      paymentsAccount: { available: true, status: 'NONE' },
    });
    await as(s.owner).patch(`/businesses/${s.bid}`, { onlinePayments: 'OPTIONAL' }).expect(409);

    // Started onboarding but didn't finish: still not allowed.
    await as(s.owner).post(`/businesses/${s.bid}/payments/connect`).expect(200);
    const pending = await as(s.owner).post(`/businesses/${s.bid}/payments/refresh`).expect(200);
    expect(pending.body.status).toBe('PENDING');
    await as(s.owner).patch(`/businesses/${s.bid}`, { onlinePayments: 'REQUIRED' }).expect(409);

    // Connecting again reuses the same account.
    const row = await prisma.business.findUniqueOrThrow({ where: { id: s.bid } });
    await as(s.owner).post(`/businesses/${s.bid}/payments/connect`).expect(200);
    expect(
      (await prisma.business.findUniqueOrThrow({ where: { id: s.bid } })).stripeAccountId,
    ).toBe(row.stripeAccountId);

    stripe.setAccountReady(row.stripeAccountId!, true);
    await webhook('account.updated', stripe.setAccountReady(row.stripeAccountId!, true)).expect(
      200,
    );
    await as(s.owner).patch(`/businesses/${s.bid}`, { onlinePayments: 'OPTIONAL' }).expect(200);
    const page = await newClient(app).get(`${API}/public/b/${s.slug}`).expect(200);
    expect(page.body.onlinePayments).toBe('OPTIONAL');

    // The account loses the ability to take payments: card payments switch off.
    await webhook('account.updated', stripe.setAccountReady(row.stripeAccountId!, false)).expect(
      200,
    );
    const after = await as(s.owner).get(`/businesses/${s.bid}`).expect(200);
    expect(after.body).toMatchObject({
      onlinePayments: 'OFF',
      paymentsAccount: { status: 'PENDING' },
    });
  });

  it('lets only the owner set up payments', async () => {
    const s = await salon();
    const staff = await as(s.owner)
      .post(`/businesses/${s.bid}/staff`, { displayName: 'Usman' })
      .expect(201);
    const email = `${unique('usman')}@example.com`;
    await as(s.owner)
      .post(`/businesses/${s.bid}/staff/${staff.body.id}/account`, {
        email,
        password: 'temporary-pass-1',
      })
      .expect(201);
    const client = newClient(app);
    const login = await client
      .post(`${API}/auth/login`)
      .send({ email, password: 'temporary-pass-1' })
      .expect(200);
    const usman: TestUser = { client, token: login.body.accessToken, email, password: '' };
    await as(usman).post(`/businesses/${s.bid}/payments/connect`).expect(403);
  });

  it('pay at the business: booked straight away, unpaid until staff record the payment', async () => {
    const s = await salon('OPTIONAL');
    const email = `${unique('cash')}@example.com`;
    const res = await newClient(app)
      .post(`${API}/public/b/${s.slug}/bookings`)
      .send({
        serviceId: s.serviceId,
        start: at('10:00'),
        customer: { name: 'Bilal Ahmed', email },
        paymentMethod: 'AT_VISIT',
        plannedPaidVia: 'CASH',
      })
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'CONFIRMED',
      checkoutUrl: null,
      payment: { method: 'AT_VISIT', status: 'UNPAID', paidVia: null, plannedVia: 'CASH' },
    });
    const mail = await waitForEmail((m) => m.to.includes(email));
    expect(mail.text).toContain('Pay at the business, in cash');

    const unpaid = await as(s.owner)
      .get(`/businesses/${s.bid}/bookings?paymentStatus=UNPAID`)
      .expect(200);
    expect((unpaid.body as BookingDto[]).map((b) => b.id)).toContain(res.body.id);

    const paid = await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${res.body.id}/payment`, {
        status: 'PAID',
        paidVia: 'CASH',
      })
      .expect(200);
    expect(paid.body.payment).toMatchObject({
      method: 'AT_VISIT',
      status: 'PAID',
      paidVia: 'CASH',
    });
    expect(paid.body.payment.paidAt).not.toBeNull();
    const after = await as(s.owner)
      .get(`/businesses/${s.bid}/bookings?paymentStatus=UNPAID`)
      .expect(200);
    expect((after.body as BookingDto[]).map((b) => b.id)).not.toContain(res.body.id);

    // Recorded by mistake: undo.
    const undone = await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${res.body.id}/payment`, { status: 'UNPAID' })
      .expect(200);
    expect(undone.body.payment).toMatchObject({ status: 'UNPAID', paidVia: null, paidAt: null });

    // "Card" here means the card machine at the business; online card payments come from Stripe.
    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${res.body.id}/payment`, {
        status: 'PAID',
        paidVia: 'CARD_ONLINE',
      })
      .expect(400);

    // Stats count only money received.
    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${res.body.id}/payment`, {
        status: 'PAID',
        paidVia: 'BANK_TRANSFER',
      })
      .expect(200);
    // Stats cover past weeks up to this one; move the appointment to earlier today.
    const start = new Date(Date.now() - 2 * 3600_000);
    await prisma.booking.update({
      where: { id: res.body.id },
      data: {
        startAt: start,
        endAt: new Date(start.getTime() + 30 * 60_000),
        blockedUntil: new Date(start.getTime() + 30 * 60_000),
      },
    });
    const stats = await as(s.owner).get(`/businesses/${s.bid}/stats`).expect(200);
    expect(stats.body.totals.collectedMinor).toBe(80_000);

    // A cancelled booking can't be marked paid.
    const other = await book(s, at('11:00'), 'AT_VISIT').expect(201);
    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${other.body.id}/status`, { status: 'CANCELLED' })
      .expect(200);
    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${other.body.id}/payment`, {
        status: 'PAID',
        paidVia: 'CASH',
      })
      .expect(409);
  });

  it('card: holds the slot without emails, then confirms and emails when the payment arrives', async () => {
    const s = await salon('OPTIONAL');
    const email = `${unique('card')}@example.com`;
    const res = await book(s, at('10:00'), 'ONLINE', email).expect(201);
    expect(res.body).toMatchObject({
      status: 'AWAITING_PAYMENT',
      payment: { method: 'ONLINE', status: 'UNPAID' },
    });
    expect(res.body.checkoutUrl).toMatch(/^https:\/\/pay\.test\/checkout\//);

    const params = stripe.calls.sessionsCreate.at(-1)!;
    expect(params).toMatchObject({
      mode: 'payment',
      customer_email: email,
      payment_intent_data: { transfer_data: { destination: s.accountId } },
      metadata: { bookingId: res.body.id, businessId: s.bid },
    });
    expect(params.line_items![0]!.price_data).toMatchObject({
      currency: 'pkr',
      unit_amount: 80_000,
    });
    const holdSeconds = params.expires_at! - Date.now() / 1000;
    expect(holdSeconds).toBeGreaterThan(29 * 60);
    expect(holdSeconds).toBeLessThan(31 * 60);
    expect(params.success_url).toMatch(new RegExp(`/booking/${res.body.manageToken}\\?paid=1$`));

    // The slot is taken meanwhile.
    await book(s, at('10:00'), 'AT_VISIT').expect(409);
    // No email yet: nothing is booked until it's paid.
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo(email)).toHaveLength(0);

    const session = await pay(res.body.checkoutUrl);
    const booking = await bookingOf(s, res.body.id);
    expect(booking.status).toBe('CONFIRMED');
    expect(booking.payment).toMatchObject({
      method: 'ONLINE',
      status: 'PAID',
      paidVia: 'CARD_ONLINE',
    });
    const mail = await waitForEmail((m) => m.to.includes(email));
    expect(mail.subject).toMatch(/Booking confirmed/);
    expect(mail.text).toContain('Paid online by card');

    // Stripe delivers at least once: a repeat changes nothing and sends nothing more.
    await webhook('checkout.session.completed', session).expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo(email)).toHaveLength(1);

    // Staff can't overwrite a payment made online.
    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${res.body.id}/payment`, { status: 'UNPAID' })
      .expect(409);

    // The customer sees it on their manage page.
    const manage = await newClient(app)
      .get(`${API}/public/bookings/${res.body.manageToken}`)
      .expect(200);
    expect(manage.body).toMatchObject({
      status: 'CONFIRMED',
      canPay: false,
      payment: { status: 'PAID', paidVia: 'CARD_ONLINE' },
    });
  });

  it('refunds a card payment when the customer cancels', async () => {
    const s = await salon('OPTIONAL');
    const res = await book(s, at('10:30'), 'ONLINE').expect(201);
    const session = await pay(res.body.checkoutUrl);

    const cancelled = await newClient(app)
      .post(`${API}/public/bookings/${res.body.manageToken}/cancel`)
      .expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', payment: { status: 'REFUNDED' } });
    expect(stripe.calls.refunds.at(-1)).toEqual({
      payment_intent: session.payment_intent,
      reverse_transfer: true,
    });
  });

  it('keeps a failed refund visible so the owner can retry it', async () => {
    const s = await salon('OPTIONAL');
    const res = await book(s, at('11:00'), 'ONLINE').expect(201);
    await pay(res.body.checkoutUrl);

    stripe.failRefunds = true;
    try {
      const cancelled = await as(s.owner)
        .patch(`/businesses/${s.bid}/bookings/${res.body.id}/status`, { status: 'CANCELLED' })
        .expect(200);
      expect(cancelled.body).toMatchObject({ status: 'CANCELLED', payment: { status: 'PAID' } });
      await as(s.owner).post(`/businesses/${s.bid}/bookings/${res.body.id}/refund`).expect(503);
    } finally {
      stripe.failRefunds = false;
    }
    const refunded = await as(s.owner)
      .post(`/businesses/${s.bid}/bookings/${res.body.id}/refund`)
      .expect(200);
    expect(refunded.body.payment).toMatchObject({ status: 'REFUNDED' });
    expect(refunded.body.payment.refundedAt).not.toBeNull();
    await as(s.owner).post(`/businesses/${s.bid}/bookings/${res.body.id}/refund`).expect(409);
  });

  it('requires a card payment when the business says so', async () => {
    const s = await salon('REQUIRED');
    const res = await book(s, at('10:00'), 'AT_VISIT').expect(201);
    expect(res.body.status).toBe('AWAITING_PAYMENT');
    expect(res.body.payment.method).toBe('ONLINE');
  });

  it('ignores a card choice when the business takes no card payments', async () => {
    const s = await salon();
    const res = await book(s, at('10:00'), 'ONLINE').expect(201);
    expect(res.body).toMatchObject({
      status: 'CONFIRMED',
      checkoutUrl: null,
      payment: { method: 'AT_VISIT' },
    });
  });

  it('releases the slot when the checkout expires, without emails', async () => {
    const s = await salon('OPTIONAL');
    const email = `${unique('expire')}@example.com`;
    const res = await book(s, at('12:00'), 'ONLINE', email).expect(201);
    const sessionId = sessionIdOf(res.body.checkoutUrl);
    await webhook('checkout.session.expired', {
      id: sessionId,
      object: 'checkout.session',
      mode: 'payment',
      status: 'expired',
      metadata: { bookingId: res.body.id },
    }).expect(200);

    expect((await bookingOf(s, res.body.id)).status).toBe('CANCELLED');
    await book(s, at('12:00'), 'AT_VISIT').expect(201);
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo(email)).toHaveLength(0);

    // Paying on a stale page after that: the money goes back.
    const session = stripe.completePayment(sessionId);
    await webhook('checkout.session.completed', session).expect(200);
    const late = await bookingOf(s, res.body.id);
    expect(late).toMatchObject({ status: 'CANCELLED', payment: { status: 'REFUNDED' } });
  });

  it('releases holds whose time ran out even if the expiry event never came', async () => {
    const s = await salon('OPTIONAL');
    const res = await book(s, at('12:30'), 'ONLINE').expect(201);
    await prisma.booking.update({
      where: { id: res.body.id },
      data: { holdExpiresAt: new Date(Date.now() - 60_000) },
    });
    await app.get(CustomerPayments).releaseExpiredHolds();
    expect((await bookingOf(s, res.body.id)).status).toBe('CANCELLED');
  });

  it('picks up a payment on the manage page when the webhook is late', async () => {
    const s = await salon('OPTIONAL');
    const res = await book(s, at('11:30'), 'ONLINE').expect(201);
    const pending = await newClient(app)
      .get(`${API}/public/bookings/${res.body.manageToken}`)
      .expect(200);
    expect(pending.body).toMatchObject({ status: 'AWAITING_PAYMENT', canPay: true });
    expect(pending.body.holdExpiresAt).not.toBeNull();

    // Unfinished payment: the manage page sends the customer back to the same checkout.
    const again = await newClient(app)
      .post(`${API}/public/bookings/${res.body.manageToken}/pay`)
      .expect(200);
    expect(again.body.url).toBe(res.body.checkoutUrl);

    stripe.completePayment(sessionIdOf(res.body.checkoutUrl)); // paid, but no webhook (yet)
    const back = await newClient(app)
      .get(`${API}/public/bookings/${res.body.manageToken}`)
      .expect(200);
    expect(back.body).toMatchObject({ status: 'CONFIRMED', payment: { status: 'PAID' } });
  });

  it('a customer can drop an unpaid booking; the checkout is closed and nobody is emailed', async () => {
    const s = await salon('OPTIONAL');
    const email = `${unique('drop')}@example.com`;
    const res = await book(s, at('10:00'), 'ONLINE', email).expect(201);
    const cancelled = await newClient(app)
      .post(`${API}/public/bookings/${res.body.manageToken}/cancel`)
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(stripe.calls.expired).toContain(sessionIdOf(res.body.checkoutUrl));
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo(email)).toHaveLength(0);
  });

  it('the business can confirm an unpaid booking: the customer then pays at the business', async () => {
    const s = await salon('OPTIONAL');
    const email = `${unique('confirm')}@example.com`;
    const res = await book(s, at('11:00'), 'ONLINE', email).expect(201);
    const confirmed = await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${res.body.id}/status`, { status: 'CONFIRMED' })
      .expect(200);
    expect(confirmed.body).toMatchObject({
      status: 'CONFIRMED',
      payment: { method: 'AT_VISIT', status: 'UNPAID' },
    });
    expect(stripe.calls.expired).toContain(sessionIdOf(res.body.checkoutUrl));
    const mail = await waitForEmail((m) => m.to.includes(email));
    expect(mail.text).toContain('Pay at the business');
    // Hold statuses can't jump straight to an outcome.
    const other = await book(s, at('12:00'), 'ONLINE').expect(201);
    await as(s.owner)
      .patch(`/businesses/${s.bid}/bookings/${other.body.id}/status`, { status: 'COMPLETED' })
      .expect(409);
  });

  it('checkout failure releases the slot and asks the customer to pay at the business', async () => {
    const s = await salon('OPTIONAL');
    const original = stripe.checkout.sessions.create;
    (stripe.checkout.sessions as { create: unknown }).create = () =>
      Promise.reject(new Error('down'));
    try {
      const res = await book(s, at('10:00'), 'ONLINE').expect(503);
      expect(res.body.message).toMatch(/pay at the business/);
    } finally {
      (stripe.checkout.sessions as { create: unknown }).create = original;
    }
    await book(s, at('10:00'), 'AT_VISIT').expect(201);
  });
});
