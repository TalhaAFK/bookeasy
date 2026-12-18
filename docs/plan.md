# BookEasy — architecture & milestone plan

Approved 2026-12-10. This is the living plan; decisions that change get an ADR in [`adr/`](adr/).

## Where we are (updated 2026-12-18)

- **Done and merged:** M1 foundation, M2 auth + catalogue, M3 slot engine + public booking page,
  M4 owner dashboard (booking management, manual bookings, rescheduling, weekly stats), several
  businesses per login (owners only; [#5](https://github.com/TalhaAFK/bookeasy/pull/5)), and M5
  booking emails with the home-page business list
  ([#6](https://github.com/TalhaAFK/bookeasy/pull/6), [ADR 0010](adr/0010-email-notifications.md)).
- **In progress:** M6 billing (`milestone-6`): Free/Pro plans and their limits, Stripe Checkout
  and portal, webhooks, and a local Stripe sandbox on :8026
  ([ADR 0011](adr/0011-billing-with-stripe-and-a-local-sandbox.md)).
- **Experiment:** customers paying businesses (`customer-payments`, branched from `milestone-6`):
  card when booking or pay at the business, paid/unpaid on every booking, refunds
  ([ADR 0012](adr/0012-customer-payments.md)). Reverses "customer deposits" being out of scope if
  it ships.
- **Next:** M7 AI booking assistant.
- **Before deploying:** remove the temporary test accounts (everything marked
  `TEMP(test-accounts)`).
- Try it: `pnpm --filter @bookeasy/api db:seed`, then log in as `demo@bookeasy.app` /
  `demo-password`. The seed includes 8 weeks of booking history, so the stats have data, and
  the demo owner runs two businesses (Glow Salon & Spa and Fade & Co Barbers).

## Product decisions (MVP)

| Topic                | Decision                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting              | Free tiers: web on Vercel, API + worker (one process) on Render, Postgres on Neon, Redis on Upstash/Render Key Value. Cold starts are documented, not hidden. |
| Domain               | None yet — `*.vercel.app`; email via Brevo SMTP with a verified single sender.                                                                                |
| AI model             | Configurable via env. Default Claude Opus 5.5; the eval script also measures Claude Haiku 5.5, and the final choice is made on measured accuracy and cost.    |
| Booking confirmation | Per-business `autoConfirm` setting, default on. PENDING bookings still block the slot.                                                                        |
| Staff accounts       | Owner creates a staff login with a temporary password; invite email after M5.                                                                                 |
| Several businesses   | An owner login can run several businesses and switch between them; staff logins can't add or pick businesses.                                                 |
| "Any staff"          | Supported; assigns the least-busy free staff member.                                                                                                          |
| Free plan over limit | Public/assistant bookings refused with a friendly message, owner notified; manual dashboard bookings never blocked.                                           |
| Plans                | Free: 50 online bookings/month, 1 staff. Pro: unlimited, monthly via Stripe. Going back to Free keeps existing staff.                                         |
| Language             | English UI; assistant understands Roman Urdu and replies in the customer's language.                                                                          |
| Out of scope         | SMS/WhatsApp, customer deposits, multi-location, calendar sync, Urdu (Nastaliq) UI.                                                                           |

## Architecture

```mermaid
flowchart LR
  Cust[Customer browser] --> Web
  Owner[Owner / Staff browser] --> Web
  subgraph Vercel
    Web["Next.js (App Router)<br/>public page + dashboard"]
  end
  subgraph API host
    API["NestJS REST API<br/>/api/v1 + Swagger"]
    Worker["BullMQ worker<br/>(same codebase, 2nd entrypoint)"]
  end
  Web -- "/api/* rewrite (same origin)" --> API
  API --> PG[(PostgreSQL)]
  API -- enqueue jobs --> Redis[(Redis)]
  Worker -- consume --> Redis
  Worker --> PG
  Worker --> Mail[SMTP: Mailpit locally, Brevo in prod]
  API <--> Stripe[Stripe test mode]
  Stripe -- webhooks --> API
  API -- tool-calling loop --> LLM[Claude API]
```

### Key decisions

| #   | Decision                                                                                                                                               | Why                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| 1   | pnpm workspaces + Turborepo                                                                                                                            | pnpm links packages; Turbo runs lint/typecheck/test/build across them with caching.   |
| 2   | Zod schemas in `packages/shared`, used by the API (own `ZodValidationPipe`) and web forms                                                              | One source of truth for validation and types.                                         |
| 3   | Browser only talks to the Vercel domain; Next.js rewrites `/api/*` to the API                                                                          | Auth cookies stay first-party; no CORS on the main path.                              |
| 4   | Custom JWT auth: 15-min access token in memory, 7-day rotating refresh token in an httpOnly cookie, stored hashed, reuse detection; argon2id passwords | Explainable token security; a replayed refresh token revokes its whole family.        |
| 5   | Row-level multi-tenancy (`businessId` everywhere) + `BusinessAccessGuard`                                                                              | Simple and sufficient; prevents cross-tenant reads.                                   |
| 6   | Business IANA timezone (default `Asia/Karachi`); working hours as local minutes; bookings as UTC `timestamptz`; Luxon                                  | Local rules vs. absolute instants; DST tested with `America/New_York`.                |
| 7   | Postgres exclusion constraint on `(staff_id, tstzrange(start_at, blocked_until))` where not cancelled → 409                                            | Makes overlaps impossible even under concurrency.                                     |
| 8   | Slot engine is a pure function                                                                                                                         | Fast, exhaustive unit tests; reused by availability, booking validation and AI tools. |
| 9   | Monthly `UsageCounter` with conditional increment in the booking transaction                                                                           | Atomic plan-limit enforcement.                                                        |
| 10  | BullMQ delayed reminder jobs with deterministic ids, idempotent worker, 15-min sweeper                                                                 | Retries, no work on the request path, self-healing.                                   |
| 11  | Stripe Checkout + Portal, raw-body signature check, event-id dedupe, limits read our DB; `BillingProvider` interface                                   | Webhooks are the source of truth; Stripe swappable for a local gateway.               |
| 12  | AI assistant: server-side tool loop with read-only tools; can only present slot ids returned by tools; booking only via the customer's own click       | "Never invents slots / only books after confirmation" enforced in code.               |
| 13  | Dashboard client-rendered; public page server-rendered                                                                                                 | Token lives in memory; public page benefits from SEO/fast first paint.                |
| 14  | One booking transition table in `shared`, used by the API and the UI; conditional status updates                                                       | API and buttons can't disagree; concurrent clicks can't both win (ADR 0009).          |
| 15  | Bookings snapshot `priceMinor`; stats grouped by local week in SQL with written-down definitions                                                       | Price changes don't rewrite history; every number is explainable (ADR 0009).          |
| 16  | CI: one parallel Turborepo run; Docker images only when build inputs change; cached Playwright browser                                                 | Feedback in about 1.5 minutes instead of 2.5 (see _CI_ below).                        |

## Database schema

ER diagram of what exists so far: [README → Data model](../README.md#data-model) (`apps/api/prisma/schema.prisma` is the source of truth).
Built: User, RefreshToken, Membership, Business, StaffMember, Service, StaffService, WorkingHours,
TimeOff, Customer (email or phone), Booking (status, source, price snapshot, cancelledAt).
Still to come: AssistantSession (M7).

## API endpoints (`/api/v1`, Swagger at `/api/docs`)

| Area     | Endpoints                                                                                                                                                                                          |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth     | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/me`                                                                                                              |
| Business | `POST /businesses`, `GET/PATCH /businesses/:bid`                                                                                                                                                   |
| Services | `GET/POST /businesses/:bid/services`, `PATCH/DELETE …/services/:id`                                                                                                                                |
| Staff    | `GET/POST …/staff`, `PATCH/DELETE …/staff/:sid`, `PUT …/staff/:sid/services`, `POST …/staff/:sid/account`                                                                                          |
| Hours    | `GET/PUT …/staff/:sid/hours`                                                                                                                                                                       |
| Time off | `GET/POST/DELETE …/time-off`                                                                                                                                                                       |
| Bookings | `GET …/bookings`, `GET …/bookings/:id`, `POST …/bookings`, `PATCH …/bookings/:id/status`, `POST …/bookings/:id/reschedule`, `GET …/availability` (staff view)                                      |
| Stats    | `GET …/stats?weeks=8` (owner only)                                                                                                                                                                 |
| Billing  | `GET …/billing`, `POST …/billing/checkout`, `POST …/billing/portal`, `POST …/billing/refresh`, `POST /webhooks/stripe`                                                                             |
| Public   | `GET /public/b/:slug`, `GET /public/b/:slug/availability`, `POST /public/b/:slug/bookings`, `GET /public/bookings/:token`, `POST /public/bookings/:token/cancel`, `POST /public/b/:slug/assistant` |
| Ops      | `GET /health`, `GET /health/ready`                                                                                                                                                                 |

## Milestones

| M   | Branch                  | Scope                                                                                                                                                                           | Status                                                        |
| --- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| M1  | `feat/m1-foundation`    | Monorepo, TS, ESLint/Prettier, commit hooks, Docker Compose, Nest skeleton (env validation, logging, helmet, CORS, health, Swagger), Next.js + shadcn skeleton, Prisma init, CI | ✅ Merged ([#1](https://github.com/TalhaAFK/bookeasy/pull/1)) |
| M2  | `feat/m2-auth-crud`     | Schema + migrations, auth, roles, CRUD for business/services/staff/hours/time off, seed, dashboard pages, integration tests                                                     | ✅ Merged ([#2](https://github.com/TalhaAFK/bookeasy/pull/2)) |
| M3  | `feat/m3-slots-booking` | Slot engine (tests first), exclusion constraint, booking endpoint, public booking page, race test, Playwright E2E                                                               | ✅ Merged ([#3](https://github.com/TalhaAFK/bookeasy/pull/3)) |
| M4  | `feat/m4-dashboard`     | Bookings management, manual bookings, stats + charts, mobile layout                                                                                                             | ✅ Merged ([#4](https://github.com/TalhaAFK/bookeasy/pull/4)) |
| M5  | `milestone-5`           | BullMQ, confirmation/cancel emails, 24h reminders, sweeper, cancel link                                                                                                         | ✅ Merged ([#6](https://github.com/TalhaAFK/bookeasy/pull/6)) |
| M6  | `milestone-6`           | Stripe Checkout/Portal, webhooks, plan limits, upgrade UI, local Stripe sandbox                                                                                                 | In progress                                                   |
| M7  | `feat/m7-assistant`     | AI booking assistant with guardrails + 20-case evaluation script                                                                                                                | Not started                                                   |
| M8  | `feat/m8-deploy`        | Deployment, demo data, error tracking, README, ADRs, CV bullets                                                                                                                 | Not started                                                   |

## CI

| Workflow     | Runs on                                                                        | Jobs                                                                                               |
| ------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `ci.yml`     | Every PR and push to `main`, except Markdown/`docs/`-only changes              | `quality` (format + one Turborepo run of lint, typecheck, unit tests, build), `integration`, `e2e` |
| `docker.yml` | PRs that touch Dockerfiles, dependencies or build config; every push to `main` | Build the API and web images (with layer cache)                                                    |

Locally, `pnpm check` runs format, lint, typecheck and unit tests in about 5 seconds (1 second when
nothing changed, thanks to Turborepo's cache).
