# 0012 — Customers paying businesses: card when booking, or at the business

- Status: Accepted (experimental branch `customer-payments`)
- Date: 2026-12-18

## Context

Until now customers paid in person and BookEasy didn't record it: a booking had a price but no
"paid" state, and the revenue figure was an estimate. Businesses asked for two things: to see who
has paid, and to take payment up front (salons lose money to no-shows). Most customers of small
salons in Pakistan still pay cash after the appointment, so paying in person has to stay the
default, and card payments must be something a business opts into.

## Decision

**Every booking has a payment state**, separate from its status: `paymentMethod` (`ONLINE` or
`AT_VISIT`), `paymentStatus` (`UNPAID`, `PAID`, `REFUNDED`), and for paid bookings `paidVia`
(`CARD_ONLINE`, `CASH`, `CARD` for a card machine, `BANK_TRANSFER`) and `paidAt`. Customers paying at
the business say how when they book (`plannedPaidVia`: cash, card machine or bank transfer); it
shows on the booking and is suggested first when staff record the payment with **Mark paid**
(which they can undo); online card payments are only ever set by
the payment provider, so staff can't overwrite them. The dashboard filters by payment state, and
stats report **collected** money (bookings marked paid) next to the revenue estimate. Existing
completed bookings were backfilled as paid with an unknown method; everything else starts unpaid.

**Each business chooses how customers pay** (`businesses.online_payments`): `OFF` (pay at the
business, the default), `OPTIONAL` (customer chooses) or `REQUIRED` (card to book). Anything but
`OFF` needs a working payment account first.

**Card payments go to the business, not to BookEasy (Stripe Connect).** Each business gets an
Express connected account and finishes Stripe's onboarding (`POST …/payments/connect` returns the
onboarding link; `account.updated` and `POST …/payments/refresh` record whether it can take
payments). Checkout runs in `payment` mode as a **destination charge**
(`payment_intent_data.transfer_data.destination`), so the money is paid out to the business and
BookEasy could take an application fee later without changing the flow. If an account loses the
ability to take payments, card payments switch off for that business.

**A card booking holds its slot as `AWAITING_PAYMENT` until it's paid.** The status is a booking
status, not a payment status, because it changes what the slot means: it is held (the exclusion
constraint only frees `CANCELLED`), it isn't confirmed, no emails or reminders go out, and it
doesn't count in stats. The checkout expires after 30 minutes (`expires_at`, Stripe's minimum);
on `checkout.session.expired` the booking is cancelled and the slot freed, and the 15-minute
sweeper does the same for holds whose expiry event never arrived. On
`checkout.session.completed` the booking becomes `CONFIRMED` (or `PENDING` for businesses that
approve bookings), paid by `CARD_ONLINE`, and the normal booking emails go out, now with a
"Payment" line. As with billing, the customer's manage page asks Stripe directly when it still
sees a held booking, so a late webhook doesn't leave a paid customer looking unconfirmed.

**Cancelling a booking paid online refunds it** (full refund, `reverse_transfer` so it comes back
from the business's account, idempotency key per booking). A failed refund doesn't undo the
cancellation: the booking stays "paid", and the owner gets a **Refund** button to retry. No-shows
aren't refunded. A payment that lands after its hold was released is refunded automatically. If
the business confirms a held booking by hand, its checkout is closed and the customer pays at the
business.

**Locally, the payments sandbox plays Stripe Connect too**: connected accounts with a simulated
onboarding page, payment-mode checkout, refunds, checkout expiry (on its own clock, or with
**Expire now**), and the matching webhooks. The contract test drives all of it with the real
Stripe SDK.

## Consequences

- One payment-state model covers cash and card, so "who still owes us" works for every business,
  including those that never turn on card payments.
- The slot engine, exclusion constraint and reminder sweeper needed no changes: a held booking is
  just another non-cancelled booking, and reminders already only look at `PENDING`/`CONFIRMED`.
- Going live needs Connect enabled on the Stripe account and three more webhook events
  (`checkout.session.expired`, `account.updated`, and `checkout.session.completed` already
  subscribed). **Stripe doesn't support businesses based in Pakistan**, so Pakistani salons
  can't receive payouts through Stripe Connect. The code keeps the provider behind one service
  (`CustomerPayments`), so a local gateway (Safepay, PayFast, JazzCash, Easypaisa) can replace it
  for those businesses; the sandbox stays useful for development either way.
- Only full refunds and no cancellation fee for now; partial refunds, deposits and fees are a
  later decision.
- This reverses "customer deposits" being out of scope in the plan; it lives on its own branch
  until it's decided whether it ships before M7.
