import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import Stripe from 'stripe';
import { createSandbox } from './server.ts';
import type { Sandbox } from './sandbox.ts';

/*
 * Contract test: the official Stripe SDK, pointed at the sandbox, must work exactly as
 * BookEasy's API uses it, and webhooks must verify with the SDK's own signature check.
 */
const SECRET = 'whsec_contract_test';
const PRICE = 'price_contract_pro';

let sandboxServer: Server;
let hookServer: Server;
let sandbox: Sandbox;
let stripe: Stripe;
let base: string;
const received: Stripe.Event[] = [];
const rejected: string[] = [];

const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );

before(async () => {
  const verifier = new Stripe('sk_test_verifier');
  hookServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        received.push(
          verifier.webhooks.constructEvent(
            Buffer.concat(chunks),
            String(req.headers['stripe-signature']),
            SECRET,
          ),
        );
        res.writeHead(200).end('{}');
      } catch (error) {
        rejected.push(String(error));
        res.writeHead(400).end();
      }
    });
  });
  const hookPort = await listen(hookServer);
  const created = createSandbox({
    publicUrl: 'http://placeholder',
    webhookUrl: `http://127.0.0.1:${hookPort}/hook`,
    webhookSecret: SECRET,
    price: { id: PRICE, amount: 1500, currency: 'usd', name: 'BookEasy Pro' },
    dataFile: null,
  });
  sandboxServer = created.server;
  sandbox = created.sandbox;
  const port = await listen(sandboxServer);
  base = `http://127.0.0.1:${port}`;
  (sandbox.config as { publicUrl: string }).publicUrl = base;
  stripe = new Stripe('sk_test_contract', {
    host: '127.0.0.1',
    port,
    protocol: 'http',
    maxNetworkRetries: 0,
  });
});

after(() => {
  sandboxServer.close();
  hookServer.close();
});

const pay = (url: string, number: string) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ number, expiry: '12 / 34', cvc: '123', name: 'Ayesha' }),
    redirect: 'manual',
  });

/** Webhooks are delivered in the background; wait until one has arrived. */
async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('Timed out waiting for webhooks');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('the Stripe SDK against the sandbox', () => {
  it('reads the Pro price', async () => {
    const price = await stripe.prices.retrieve(PRICE);
    assert.equal(price.unit_amount, 1500);
    assert.equal(price.recurring?.interval, 'month');
  });

  it('rejects requests without a test key, with a Stripe error', async () => {
    const res = await fetch(`${base}/v1/prices/${PRICE}`);
    assert.equal(res.status, 401);
    await assert.rejects(
      stripe.customers.retrieve('cus_missing'),
      (error: Stripe.errors.StripeError) => {
        assert.equal(error.code, 'resource_missing');
        assert.equal(error.statusCode, 404);
        return true;
      },
    );
  });

  it('subscribes through checkout, signs the webhooks, and the portal cancels', async () => {
    const customer = await stripe.customers.create(
      { name: 'Glow Salon', email: 'owner@example.com', metadata: { businessId: 'b-1' } },
      { idempotencyKey: 'customer-b-1' },
    );
    const again = await stripe.customers.create(
      { name: 'Glow Salon', email: 'owner@example.com', metadata: { businessId: 'b-1' } },
      { idempotencyKey: 'customer-b-1' },
    );
    assert.equal(again.id, customer.id, 'an idempotent retry returns the same customer');

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customer.id,
      client_reference_id: 'b-1',
      line_items: [{ price: PRICE, quantity: 1 }],
      success_url: 'http://app.test/billing?checkout=success',
      cancel_url: 'http://app.test/billing?checkout=cancelled',
      metadata: { businessId: 'b-1' },
      subscription_data: { metadata: { businessId: 'b-1' } },
    });
    assert.match(session.url!, /\/checkout\/cs_test_/);

    const declined = await pay(session.url!, '4000 0000 0000 0002');
    assert.equal(declined.status, 402);
    assert.match(await declined.text(), /Your card was declined/);

    const paid = await pay(session.url!, '4242 4242 4242 4242');
    assert.equal(paid.status, 303);
    assert.equal(paid.headers.get('location'), 'http://app.test/billing?checkout=success');

    const { data } = await stripe.subscriptions.list({
      customer: customer.id,
      status: 'all',
      limit: 1,
    });
    const sub = data[0]!;
    assert.equal(sub.status, 'active');
    assert.equal(sub.metadata.businessId, 'b-1');
    assert.equal(sub.items.data[0]!.price.id, PRICE);
    assert.ok(sub.items.data[0]!.current_period_end > Date.now() / 1000 + 27 * 86400);

    const completed = await stripe.checkout.sessions.retrieve(session.id);
    assert.equal(completed.status, 'complete');
    assert.equal(completed.subscription, sub.id);

    const portal = await stripe.billingPortal.sessions.create({
      customer: customer.id,
      return_url: 'http://app.test/billing',
    });
    const cancel = await fetch(`${portal.url}/cancel`, { method: 'POST' });
    assert.equal(cancel.status, 200);
    assert.equal((await stripe.subscriptions.retrieve(sub.id)).cancel_at_period_end, true);

    sandbox.renew(sub.id); // the period ends
    assert.equal((await stripe.subscriptions.retrieve(sub.id)).status, 'canceled');

    await sandbox.webhooks.idle();
    assert.deepEqual(rejected, []);
    const types = received.map((e) => e.type);
    for (const type of [
      'customer.subscription.created',
      'invoice.paid',
      'checkout.session.completed',
      'customer.subscription.updated',
      'customer.subscription.deleted',
    ]) {
      assert.ok(types.includes(type as Stripe.Event.Type), `${type} was delivered`);
    }
    assert.ok(
      types.indexOf('customer.subscription.created') < types.indexOf('checkout.session.completed'),
    );
  });

  it('fails renewals on the 0341 card: past due, then ended', async () => {
    const customer = await stripe.customers.create({ email: 'late@example.com' });
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customer.id,
      line_items: [{ price: PRICE, quantity: 1 }],
      success_url: 'http://app.test/ok',
    });
    assert.equal((await pay(session.url!, '4000000000000341')).status, 303);
    const subId = (await stripe.checkout.sessions.retrieve(session.id)).subscription as string;

    assert.equal(sandbox.renew(subId).status, 'past_due');
    assert.equal(sandbox.renew(subId).status, 'canceled');
    const charges = Object.values(sandbox.state.charges).filter((c) => c.customer === customer.id);
    assert.deepEqual(charges.map((c) => c.status).sort(), ['failed', 'failed', 'succeeded']);
  });

  it('answers unknown endpoints like Stripe does', async () => {
    const res = await fetch(`${base}/v1/payouts`, {
      headers: { authorization: 'Bearer sk_test_x' },
    });
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(body.error.message, /Unrecognized request URL/);
  });
});

describe('customers paying a business (Connect, payment mode, refunds)', () => {
  const onboard = async () => {
    const account = await stripe.accounts.create({
      type: 'express',
      email: 'owner@salon.test',
      business_profile: { name: 'Glow Salon' },
      metadata: { businessId: 'b1' },
    });
    assert.equal(account.charges_enabled, false);
    const link = await stripe.accountLinks.create({
      account: account.id,
      type: 'account_onboarding',
      refresh_url: 'http://app.test/settings?payments=retry',
      return_url: 'http://app.test/settings?payments=connected',
    });
    const done = await fetch(link.url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: 'Glow Salon', email: 'owner@salon.test' }),
      redirect: 'manual',
    });
    assert.equal(done.headers.get('location'), 'http://app.test/settings?payments=connected');
    // A used link sends the business to refresh_url, as Stripe does.
    const again = await fetch(link.url, { redirect: 'manual' });
    assert.equal(again.headers.get('location'), 'http://app.test/settings?payments=retry');
    return account.id;
  };

  const checkout = (destination: string, bookingId: string) =>
    stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: 'ali@example.com',
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'pkr',
            unit_amount: 150000,
            product_data: { name: 'Haircut with Sara' },
          },
        },
      ],
      payment_intent_data: { transfer_data: { destination }, metadata: { bookingId } },
      metadata: { bookingId },
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      success_url: 'http://app.test/booking/t?paid=1',
      cancel_url: 'http://app.test/booking/t',
    });

  it('onboards a business, takes a card payment for it and refunds it', async () => {
    const accountId = await onboard();
    assert.equal((await stripe.accounts.retrieve(accountId)).charges_enabled, true);

    const session = await checkout(accountId, 'bk_1');
    assert.equal(session.mode, 'payment');
    assert.equal(session.amount_total, 150000);
    assert.equal((await pay(session.url!, '4242424242424242')).status, 303);

    const paid = await stripe.checkout.sessions.retrieve(session.id);
    assert.equal(paid.status, 'complete');
    assert.equal(paid.payment_status, 'paid');
    const pi = await stripe.paymentIntents.retrieve(paid.payment_intent as string);
    assert.equal(pi.transfer_data?.destination, accountId);
    assert.equal(pi.metadata.bookingId, 'bk_1');

    const refund = await stripe.refunds.create(
      { payment_intent: pi.id, reverse_transfer: true },
      { idempotencyKey: 'refund-bk_1' },
    );
    assert.equal(refund.status, 'succeeded');
    assert.equal(refund.amount, 150000);
    // Same idempotency key: the same refund, not a second one or an error.
    const replay = await stripe.refunds.create(
      { payment_intent: pi.id, reverse_transfer: true },
      { idempotencyKey: 'refund-bk_1' },
    );
    assert.equal(replay.id, refund.id);
    await assert.rejects(stripe.refunds.create({ payment_intent: pi.id }), /already been refunded/);

    await waitFor(() =>
      ['account.updated', 'checkout.session.completed', 'charge.refunded'].every((t) =>
        received.some((e) => e.type === t),
      ),
    );
    const completed = received.find(
      (e) => e.type === 'checkout.session.completed' && e.data.object.id === session.id,
    );
    assert.equal((completed!.data.object as Stripe.Checkout.Session).metadata?.bookingId, 'bk_1');
  });

  it('declines a card without completing the checkout', async () => {
    const accountId = await onboard();
    const session = await checkout(accountId, 'bk_2');
    assert.equal((await pay(session.url!, '4000000000000002')).status, 402);
    assert.equal((await stripe.checkout.sessions.retrieve(session.id)).status, 'open');
  });

  it('expires an unpaid checkout and says so by webhook', async () => {
    const accountId = await onboard();
    const session = await checkout(accountId, 'bk_3');
    const expired = await stripe.checkout.sessions.expire(session.id);
    assert.equal(expired.status, 'expired');
    assert.equal(expired.url, null);
    await waitFor(() =>
      received.some(
        (e) => e.type === 'checkout.session.expired' && e.data.object.id === session.id,
      ),
    );
    await assert.rejects(stripe.checkout.sessions.expire(session.id), /Only open/);
  });

  it('refuses a hold shorter than Stripe allows', async () => {
    await assert.rejects(
      stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [
          {
            quantity: 1,
            price_data: { currency: 'pkr', unit_amount: 100, product_data: { name: 'x' } },
          },
        ],
        expires_at: Math.floor(Date.now() / 1000) + 60,
        success_url: 'http://app.test/ok',
      }),
      /expires_at/,
    );
  });
});
