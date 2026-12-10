# BookEasy — architecture & milestone plan

Approved 2026-12-10. This is the living plan; decisions that change get an ADR in [`adr/`](adr/).

## Product decisions (MVP)

| Topic                | Decision                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting              | Free tiers: web on Vercel, API + worker (one process) on Render, Postgres on Neon, Redis on Upstash/Render Key Value. Cold starts are documented, not hidden. |
| Domain               | None yet — `*.vercel.app`; email via Brevo SMTP with a verified single sender.                                                                                |
| AI model             | Configurable via env. Default Claude Opus 5.5; the eval script also measures Claude Haiku 5.5, and the final choice is made on measured accuracy and cost.    |
| Booking confirmation | Per-business `autoConfirm` setting, default on. PENDING bookings still block the slot.                                                                        |
| Staff accounts       | Owner creates a staff login with a temporary password; invite email after M5.                                                                                 |
| "Any staff"          | Supported; assigns the least-busy free staff member.                                                                                                          |
| Free plan over limit | Public/assistant bookings refused with a friendly message, owner notified; manual dashboard bookings never blocked.                                           |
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
| 7   | Postgres exclusion constraint on `(staff_id, tstzrange(start_at, end_at))` where not cancelled → 409                                                   | Makes overlaps impossible even under concurrency.                                     |
| 8   | Slot engine is a pure function                                                                                                                         | Fast, exhaustive unit tests; reused by availability, booking validation and AI tools. |
| 9   | Monthly `UsageCounter` with conditional increment in the booking transaction                                                                           | Atomic plan-limit enforcement.                                                        |
| 10  | BullMQ delayed reminder jobs with deterministic ids, idempotent worker, 15-min sweeper                                                                 | Retries, no work on the request path, self-healing.                                   |
| 11  | Stripe Checkout + Portal, raw-body signature check, event-id dedupe, limits read our DB; `BillingProvider` interface                                   | Webhooks are the source of truth; Stripe swappable for a local gateway.               |
| 12  | AI assistant: server-side tool loop with read-only tools; can only present slot ids returned by tools; booking only via the customer's own click       | "Never invents slots / only books after confirmation" enforced in code.               |
| 13  | Dashboard client-rendered; public page server-rendered                                                                                                 | Token lives in memory; public page benefits from SEO/fast first paint.                |

## Database schema

ER diagram of what exists so far: [README → Data model](../README.md#data-model) (`apps/api/prisma/schema.prisma` is the source of truth).
Entities: User, RefreshToken, Membership, Business, StaffMember, Service, StaffService, WorkingHours,
TimeOff, Customer, Booking, Subscription, UsageCounter, StripeEvent, AssistantSession.

## API endpoints (`/api/v1`, Swagger at `/api/docs`)

| Area     | Endpoints                                                                                                                                                                                          |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth     | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/me`                                                                                                              |
| Business | `POST /businesses`, `GET/PATCH /businesses/:bid`                                                                                                                                                   |
| Services | `GET/POST /businesses/:bid/services`, `PATCH/DELETE …/services/:id`                                                                                                                                |
| Staff    | `GET/POST …/staff`, `PATCH/DELETE …/staff/:sid`, `PUT …/staff/:sid/services`, `POST …/staff/:sid/account`                                                                                          |
| Hours    | `GET/PUT …/staff/:sid/hours`                                                                                                                                                                       |
| Time off | `GET/POST/DELETE …/time-off`                                                                                                                                                                       |
| Bookings | `GET …/bookings`, `GET …/bookings/:id`, `POST …/bookings`, `PATCH …/bookings/:id/status`, `POST …/bookings/:id/reschedule`                                                                         |
| Stats    | `GET …/stats?weeks=8`                                                                                                                                                                              |
| Billing  | `GET …/billing`, `POST …/billing/checkout`, `POST …/billing/portal`, `POST /webhooks/stripe`                                                                                                       |
| Public   | `GET /public/b/:slug`, `GET /public/b/:slug/availability`, `POST /public/b/:slug/bookings`, `GET /public/bookings/:token`, `POST /public/bookings/:token/cancel`, `POST /public/b/:slug/assistant` |
| Ops      | `GET /health`, `GET /health/ready`                                                                                                                                                                 |

## Milestones

| M   | Branch                  | Scope                                                                                                                                                                           |
| --- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | `feat/m1-foundation`    | Monorepo, TS, ESLint/Prettier, commit hooks, Docker Compose, Nest skeleton (env validation, logging, helmet, CORS, health, Swagger), Next.js + shadcn skeleton, Prisma init, CI |
| M2  | `feat/m2-auth-crud`     | Schema + migrations, auth, roles, CRUD for business/services/staff/hours/time off, seed, dashboard pages, integration tests                                                     |
| M3  | `feat/m3-slots-booking` | Slot engine (tests first), exclusion constraint, booking endpoint, public booking page, race test, Playwright E2E                                                               |
| M4  | `feat/m4-dashboard`     | Bookings management, manual bookings, stats + charts, mobile layout                                                                                                             |
| M5  | `feat/m5-notifications` | BullMQ, confirmation/cancel emails, 24h reminders, sweeper, cancel link                                                                                                         |
| M6  | `feat/m6-billing`       | Stripe Checkout/Portal, webhooks, plan limits, upgrade UI                                                                                                                       |
| M7  | `feat/m7-assistant`     | AI booking assistant with guardrails + 20-case evaluation script                                                                                                                |
| M8  | `feat/m8-deploy`        | Deployment, demo data, error tracking, README, ADRs, CV bullets                                                                                                                 |
