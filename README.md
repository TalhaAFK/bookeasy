# BookEasy

Appointment booking SaaS for small businesses in Pakistan (clinics, salons, tutors):
each business gets a public booking page, a slot engine that prevents double bookings,
an owner dashboard, email reminders, subscription plans and an AI booking assistant.

> Work in progress — see [docs/plan.md](docs/plan.md) for the architecture and milestone plan,
> and [docs/adr/](docs/adr/) for the decisions behind it.

## Tech stack

| Layer    | Choice                                                                                      |
| -------- | ------------------------------------------------------------------------------------------- |
| Monorepo | pnpm workspaces + Turborepo (`apps/web`, `apps/api`, `apps/pay-sandbox`, `packages/shared`) |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui                    |
| Backend  | NestJS 12, REST + OpenAPI (Swagger), Zod validation, pino logging                           |
| Data     | PostgreSQL 18 + Prisma 7, Redis 8 + BullMQ                                                  |
| Payments | Stripe (official SDK); locally a Stripe-compatible sandbox                                  |
| Quality  | ESLint, Prettier, Jest, Playwright, Conventional Commits, GitHub Actions                    |
| Infra    | Docker / docker-compose; Vercel (web) + Render (API)                                        |

## Run locally

Prerequisites: Node 24 (`nvm install`), pnpm (`corepack enable`), Docker.

```bash
cp .env.example .env
pnpm install

# Option A — everything in containers (the API applies migrations when it starts)
docker compose up --build            # web :3000 · api :4000 · payments sandbox :8026

# Option B — infrastructure in Docker, apps on the host with hot reload
docker compose up -d db redis mailpit
pnpm --filter @bookeasy/api db:migrate
pnpm dev                             # web, API and the payments sandbox

# Either way, load the demo business (safe to re-run: it resets the demo data)
pnpm --filter @bookeasy/api db:seed
```

**One command to (re)start everything:** `./run.sh` stops any running app servers, starts
Postgres/Redis/Mailpit, applies new migrations (your data is kept), loads the demo data if the
database is empty, and starts web, API and the payments sandbox. Once they answer, it opens a new
browser window with a tab each for the app, the API docs, the email inbox and the payments
sandbox (`--no-browser` skips that). **`./run.sh --reset`** starts
over instead: it wipes the local database, reloads the demo data and empties Redis, the Mailpit
inbox and the payments sandbox. Neither touches your code.

Demo logins (public on purpose, for local use and the live demo). The owner runs two businesses,
"Glow Salon & Spa" and "Fade & Co Barbers"; switch between them in the dashboard menu:

| Role  | Email                | Password        |
| ----- | -------------------- | --------------- |
| Owner | `demo@bookeasy.app`  | `demo-password` |
| Staff | `hamza@bookeasy.app` | `demo-password` |

Useful URLs: demo booking page <http://localhost:3000/b/glow-salon> · API docs
<http://localhost:4000/api/docs> · health <http://localhost:4000/health/ready> · email inbox (Mailpit)
<http://localhost:8025> · payments sandbox <http://localhost:8026>

## Scripts

| Command                                  | What it does                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                               | Run web + API in watch mode                                                                                    |
| `pnpm check`                             | **Before pushing:** format, lint, typecheck and unit tests in one cached run (~5 s; ~1 s when nothing changed) |
| `pnpm build`                             | Build every package (Turborepo, cached)                                                                        |
| `pnpm lint` / `pnpm typecheck`           | ESLint / TypeScript across the repo                                                                            |
| `pnpm test`                              | Unit tests                                                                                                     |
| `pnpm test:integration`                  | API tests against real Postgres + Redis (needs `docker compose up -d db redis`)                                |
| `pnpm --filter @bookeasy/web test:e2e`   | Playwright browser tests, desktop + mobile (reuses `pnpm dev` if running)                                      |
| `pnpm --filter @bookeasy/api db:migrate` | Create/apply migrations in development                                                                         |
| `pnpm --filter @bookeasy/api db:seed`    | Reset the demo business and logins                                                                             |
| `pnpm format`                            | Prettier                                                                                                       |

### What CI runs

Every pull request runs lint, typecheck, unit tests and build (one parallel Turborepo run), API
integration tests against Postgres and Redis, and Playwright tests against production builds:
about a minute and a half in total, in parallel. The Docker images, the slowest check, are
built only when Dockerfiles, dependencies or build config change, and always on `main`.
Changes to Markdown and `docs/` skip CI.

## Booking as a customer

The home page (<http://localhost:3000>) has **Book an appointment**: a list of businesses taking
online bookings, with a search across names, areas and services. Each opens the business's
booking page (`/b/<slug>`); no account is needed. Businesses appear there only if the owner turns
on **Show on the BookEasy home page** in Settings (the demo and test businesses are on), and only
while they have something bookable.

## The owner dashboard

Log in as the demo owner and open **Bookings**: today's, upcoming and past bookings, filtered by
status or staff. Each booking shows only the actions its status allows (confirm, cancel, mark
completed or no-show, reschedule). **New booking** takes a phone or walk-in booking: the same slot
rules as the public page, without the minimum notice, and an email is optional. **Stats** (owner
only) shows bookings per week, the no-show rate and a revenue estimate for the last 8 weeks, with
the definitions on the page. Staff logins see only their own bookings.

One owner login can run several businesses: **Add a business** in the menu creates another one
with its own booking page, services, staff and bookings, and the menu's business picker switches
between them. Both are for owners only: a staff login works in its one business and can't add
or pick businesses (the API refuses business creation for staff-only logins too).

## Emails

Every email the app sends lands in **Mailpit**, a local test inbox: open
<http://localhost:8025> (also linked as **Test inbox** in the dashboard menu in development).
Nothing reaches a real inbox, so any address works, including made-up customer emails.

| When                                      | Customer gets                                                 | Business gets\*          |
| ----------------------------------------- | ------------------------------------------------------------- | ------------------------ |
| Someone books on the public page          | Confirmation (or "request received" if manual approval is on) | New booking (or request) |
| The business confirms a pending booking   | "Your booking is confirmed"                                   | –                        |
| The business adds a booking with an email | Confirmation                                                  | –                        |
| The business moves a booking              | New time                                                      | –                        |
| The business cancels                      | Cancellation                                                  | –                        |
| The customer cancels from their link      | Cancellation receipt                                          | Cancelled by customer    |
| 24 hours before the appointment           | Reminder                                                      | –                        |

\*To the business email (Settings; it starts as the owner's login email) and to the staff
member the booking is with, if their profile has an email. Customer emails reply to the business.

Every customer email links to **/booking/&lt;secret&gt;**, where they can see and cancel their
booking without an account. Emails are sent by a background worker (BullMQ on Redis), so a slow
mail server never slows a booking down; failed sends are retried for about 5 minutes, and a
sweeper re-queues any reminder that went missing. See
[ADR 0010](docs/adr/0010-email-notifications.md).

The temporary test accounts (`b1`, `b1_s1`, …) aren't email addresses, so their notifications go
to `b1@bookeasy.test`, `b1_s1@bookeasy.test` and so on; open those in Mailpit.

### Sending real email (Gmail, Brevo, …)

Only `.env` changes; restart the API afterwards. For Gmail:

1. Turn on 2-Step Verification for the Google account, then create an **app password** at
   <https://myaccount.google.com/apppasswords>.
2. Set:

   ```bash
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_SECURE=true
   SMTP_USER=you@gmail.com
   SMTP_PASS=abcdefghijklmnop   # the 16-character app password, without spaces
   MAIL_FROM=you@gmail.com      # Gmail only sends as the signed-in address
   ```

Any other SMTP provider works the same way (Brevo: `smtp-relay.brevo.com`, port 587,
`SMTP_SECURE=false`). Real emails then go to real addresses, so use your own addresses as
customers while testing. Set `SMTP_HOST=localhost` and `SMTP_PORT=1025` to go back to Mailpit.

## Billing

Businesses start on **Free**: 50 online bookings a month and 1 staff member. **Pro** (a monthly
subscription) removes both limits. Only customers' bookings count (the booking page, later the
assistant); bookings the owner adds in the dashboard never count and are never refused. A business
that goes back to Free keeps all its staff; it just can't add more. Owners see their plan, usage
and payments under **Billing** in the dashboard; staff don't.

When a Free business has used its online bookings for the month, its booking page says so and asks
customers to contact the business, and the owner gets one email about it that month.

Payments run on **Stripe**. Locally, Stripe is played by the **payments sandbox**
(`apps/pay-sandbox`), the way Mailpit plays the mail server:

- **<http://localhost:8026>**: every simulated payment, subscription, customer and webhook call,
  newest first. Also linked as **Test payments** in the dashboard menu in development.
- The API talks to it with the **official Stripe SDK**. The sandbox implements the parts of
  Stripe's API that BookEasy uses, a checkout page, a billing portal, and signed webhooks.
- **Simulate renewal** on a subscription jumps to the end of its billing period, so you can see
  renewals, failed payments and cancellations without waiting a month.

| Test card             | What happens                                                         |
| --------------------- | -------------------------------------------------------------------- |
| `4242 4242 4242 4242` | Payment succeeds                                                     |
| `4000 0000 0000 0002` | Declined                                                             |
| `4000 0000 0000 9995` | Declined: insufficient funds                                         |
| `4000 0000 0000 0341` | First payment succeeds; renewals fail (past due, then the plan ends) |

Use any future expiry date (e.g. `12/34`) and any CVC. Real card numbers are refused.

To try it, log in as `b1` (blank password) and open **Billing**: the test businesses start on
Free. To reach the limits without making 50 bookings, lower `FREE_PLAN_MONTHLY_BOOKINGS` in
`.env` and restart the API.

| What happens                                  | BookEasy                                                            |
| --------------------------------------------- | ------------------------------------------------------------------- |
| The owner pays at checkout                    | Pro straight away; "Welcome to Pro" email                           |
| The owner cancels in the portal               | Stays Pro until the end of the paid period, then Free (email)       |
| A renewal fails                               | Stays Pro while Stripe retries, owner is emailed to update the card |
| Retries run out, or the subscription is ended | Free (email)                                                        |

How it fits together, and why the plan is copied from Stripe rather than trusted from the
browser: [ADR 0011](docs/adr/0011-billing-with-stripe-and-a-local-sandbox.md).

### Using real Stripe

Only `.env` changes; restart the API afterwards. Start with Stripe's **test mode** (no real money,
Stripe's own test cards), then switch the same values to live keys when you go live.

1. In the [Stripe dashboard](https://dashboard.stripe.com/test/products), create a product
   "BookEasy Pro" with a **recurring monthly price**; copy the price id (`price_…`).
2. Copy your secret key (`sk_test_…`) from **Developers → API keys**.
3. Webhooks: in production, add an endpoint `https://<your API>/api/v1/webhooks/stripe` under
   **Developers → Webhooks** with the events `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted` and `invoice.payment_failed` (plus `checkout.session.expired`
   and `account.updated` for customer card payments), and copy its signing secret.
   On a laptop, run `stripe listen --forward-to localhost:4000/api/v1/webhooks/stripe` (the
   Stripe CLI) and use the `whsec_…` it prints.
4. Turn on the **customer portal** in Stripe's settings (Billing → Customer portal).
5. Set:

   ```bash
   STRIPE_API_URL=                        # empty: the real api.stripe.com
   STRIPE_SECRET_KEY=sk_test_...
   STRIPE_WEBHOOK_SECRET=whsec_...
   STRIPE_PRICE_PRO=price_...
   ```

Businesses that subscribed in the sandbox have sandbox customer ids, which real Stripe doesn't
know; reset the database (`./run.sh --reset`) when you switch. To turn billing off completely,
leave `STRIPE_SECRET_KEY` empty: everyone stays on Free and Billing says payments aren't set up.

## Customers paying businesses

Every booking shows whether the customer has paid: **Unpaid**, **Paid** (with how: cash, card
machine, bank transfer or card online) or **Refunded**. Staff record in-person payments with
**Mark paid** on the booking (and can undo it); the bookings list filters by payment, and Stats
shows money **collected** next to the revenue estimate.

Each business picks how customers pay, in **Settings → Card payments**:

| Setting             | Customers                                                            |
| ------------------- | -------------------------------------------------------------------- |
| Pay at the business | Book straight away and pay in person (the default)                   |
| Customer chooses    | Pick "Pay now by card" or "Pay at the business" when booking         |
| Card required       | Pay by card to book; the booking is confirmed once the payment is in |

Card payments need a payment account first (**Set up card payments**). The money goes to the
business's own account (Stripe Connect), not to BookEasy. A card booking holds its time for 30
minutes while the customer pays; if they don't, the time is freed. Cancelling a booking paid by
card refunds it; if a refund fails, the owner sees a **Refund** button to try again.

Locally, it all runs in the payments sandbox (<http://localhost:8026>): **Set up card payments**
opens a simulated onboarding page, the customer pays on the sandbox checkout with a test card, and
the sandbox lists each business's account, every customer payment and refund, and checkouts still
waiting to be paid (**Expire now** pretends the customer never paid).

Every customer is asked **How will you pay?** when booking: cash, card at the business or bank
transfer, plus **Pay now by card** if the business takes card payments. Their answer shows on the
booking ("Unpaid · will pay cash"), and **Mark paid** suggests it.

To try it: the test businesses (`/b/test-b1`, `/b/test-b2`) already take card payments; `./run.sh`
sets up their sandbox payment accounts once the sandbox is running. Book there with "Pay now by
card", or log in as `b1` and change it under **Settings → Card payments**.

With real Stripe, also turn on **Connect** in the Stripe dashboard and add the webhook events
`checkout.session.expired` and `account.updated`. Stripe Connect doesn't support businesses based
in Pakistan; see [ADR 0012](docs/adr/0012-customer-payments.md).

## Data model

`apps/api/prisma/schema.prisma` is the source of truth. Every business-owned row carries a
`businessId` (row-level multi-tenancy, [ADR 0006](docs/adr/0006-row-level-multi-tenancy.md)).
Working hours are local minutes in the business's timezone; instants are UTC `timestamptz`
([ADR 0007](docs/adr/0007-schedule-in-local-time-bookings-in-utc.md)). A Postgres exclusion
constraint makes overlapping bookings for one staff member impossible
([ADR 0008](docs/adr/0008-exclusion-constraint-and-pure-slot-engine.md)). Status changes follow one
shared transition table, and bookings keep the price they were made at
([ADR 0009](docs/adr/0009-booking-lifecycle-and-stats-definitions.md)).

```mermaid
erDiagram
  User ||--o{ RefreshToken : "has sessions"
  User ||--o{ Membership : "belongs to"
  Business ||--o{ Membership : "has members"
  User |o--o{ StaffMember : "may log in as (one per business)"
  Business ||--o{ StaffMember : employs
  Business ||--o{ Service : offers
  StaffMember ||--o{ StaffService : performs
  Service ||--o{ StaffService : "performed by"
  StaffMember ||--o{ WorkingHours : works
  Business ||--o{ TimeOff : "closed (staffId null)"
  StaffMember |o--o{ TimeOff : "on leave"
  Business ||--o{ Customer : "has"
  Customer ||--o{ Booking : makes
  StaffMember ||--o{ Booking : "works"
  Service ||--o{ Booking : "booked as"
  Business ||--o| Subscription : "pays through"
  Business ||--o{ UsageCounter : "counts bookings in"

  User {
    uuid id PK
    string email UK "lowercased"
    string passwordHash "argon2id"
  }
  RefreshToken {
    uuid id PK
    string tokenHash UK "SHA-256, never the token"
    uuid familyId "reuse revokes the family"
    timestamptz expiresAt
    timestamptz revokedAt
  }
  Membership {
    uuid userId PK
    uuid businessId PK
    enum role "OWNER | STAFF"
  }
  Business {
    uuid id PK
    string slug UK "public booking page"
    string timezone "IANA, default Asia/Karachi"
    string email "booking notifications, reply-to"
    bool autoConfirm
    int slotStepMinutes
    enum plan "FREE | PRO (set from Stripe)"
  }
  Subscription {
    uuid businessId PK "one Stripe customer per business"
    string stripeCustomerId UK
    string stripeSubscriptionId UK
    string status "copied from Stripe"
    timestamptz currentPeriodEnd
    bool cancelAtPeriodEnd
  }
  UsageCounter {
    uuid businessId PK
    string period PK "YYYY-MM, business time zone"
    int onlineBookings "incremented in the booking's transaction"
  }
  StaffMember {
    uuid id PK
    uuid businessId FK
    uuid userId FK "null = no login; one profile per business"
    bool isActive
  }
  Service {
    uuid id PK
    uuid businessId FK
    int durationMinutes
    int bufferAfterMinutes
    int priceMinor "paisa, never floats"
    bool isActive "soft delete"
  }
  StaffService {
    uuid staffId PK
    uuid serviceId PK
  }
  WorkingHours {
    uuid id PK
    uuid staffId FK
    int weekday "1 = Mon ... 7 = Sun"
    int startMinute "local minutes"
    int endMinute
  }
  TimeOff {
    uuid id PK
    uuid businessId FK
    uuid staffId FK "null = whole business"
    timestamptz startsAt
    timestamptz endsAt
  }
  Customer {
    uuid id PK
    uuid businessId FK
    string email "optional; unique per business"
    string phone "email or phone required"
  }
  Booking {
    uuid id PK
    uuid staffId FK
    uuid serviceId FK
    uuid customerId FK
    timestamptz startAt
    timestamptz endAt
    timestamptz blockedUntil "endAt + buffer; no overlap per staff"
    enum status "PENDING | CONFIRMED | COMPLETED | NO_SHOW | CANCELLED"
    enum source "WEB | ASSISTANT | DASHBOARD"
    int priceMinor "price when booked"
    timestamptz cancelledAt
    timestamptz reminderSentAt "claimed before sending"
    string manageTokenHash UK "SHA-256, never the token"
  }
```

Subscriptions, usage counters, Stripe events and assistant sessions arrive in later milestones
(see the [plan](docs/plan.md#database-schema)).
