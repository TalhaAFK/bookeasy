# 0011 — Billing with Stripe, and a local Stripe sandbox

- Status: Accepted
- Date: 2026-12-18

## Context

Businesses on the Free plan get 50 online bookings a month and one staff member; Pro removes the
limits for a monthly fee. We need checkout, a place for owners to change their card or cancel,
renewals, and failed-payment handling, without building any of that ourselves. Developers must
be able to try every payment path on a laptop with no Stripe account and no internet, and going
live must not mean rewriting the billing code.

## Decision

**Stripe Checkout and the Stripe customer portal**, called with the official Stripe SDK. BookEasy
never sees card details.

**Stripe is the source of truth; webhooks only say "something changed".** On
`checkout.session.completed` and `customer.subscription.*`, the API re-reads the subscription from
Stripe and copies status, period end and cancel flag into a `subscriptions` row, and sets
`businesses.plan` from the status (`active`, `trialing` and `past_due` mean Pro). Applying the
current state instead of each event's payload makes late, repeated and out-of-order events
harmless. Event ids are recorded (`stripe_events`) so a redelivery is acknowledged without side
effects, and the signature is verified on the raw request body. After checkout the billing page
also asks the API to re-read the subscription, so the upgrade shows even when a webhook is slow
or can't reach the machine.

**Limits are checked where the booking is written.** Online bookings are counted per business and
calendar month (business time zone) in `usage_counters`, with one conditional upsert inside the
booking's transaction: two customers can't both take the 50th booking, and a booking that fails
(a lost race for the slot) doesn't use the allowance. Dashboard bookings are never counted or
refused. The owner is emailed once a month when the limit first turns a customer away.

**Locally, a Stripe stand-in: `apps/pay-sandbox`** (port 8026). It implements the slice of
Stripe's REST API that BookEasy uses (same paths, form-encoded parameters, objects, errors and
idempotency keys), a hosted checkout page with Stripe-style test cards, a billing portal, renewals
on demand, and webhooks signed exactly like Stripe's. The API points the SDK at it with
`STRIPE_API_URL`; everything else is the production code path. A contract test runs the real SDK
against the sandbox and verifies its webhooks with the SDK's own signature check, so the two
can't drift apart silently.

## Alternatives considered

- **Real Stripe in test mode for development.** Faithful, but every developer and CI run needs
  a Stripe account, keys, internet and the Stripe CLI for webhooks, and renewals can only be
  tested with Stripe's test clocks. Still the next step before going live (README → Billing).
- **`stripe-mock`.** Stripe's official mock returns canned responses and keeps no state: no
  checkout page, no webhooks, a created subscription can't be read back.
- **A payment interface with a fake implementation.** Keeps the SDK out of development entirely,
  so the code that runs in production would be the code that's never run locally.
- **Counting bookings with `count(*)` before inserting.** Simpler, but two requests can both pass
  the check; and the count would include bookings that were later rolled back.

## Consequences

- Moving to real Stripe is configuration only: empty `STRIPE_API_URL` and set the key, webhook
  secret and price. Customer ids from the sandbox mean nothing to real Stripe, so the database is
  reset when switching.
- The sandbox covers only what BookEasy calls today; a new Stripe call needs a matching sandbox
  endpoint (the contract test fails until it exists).
- `past_due` keeps Pro while Stripe retries, so a business isn't cut off by one failed renewal.
- In production the API refuses live keys with a custom `STRIPE_API_URL`, so a misconfigured
  deploy can't send real keys to a sandbox.
