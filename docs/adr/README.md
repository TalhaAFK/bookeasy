# Architecture Decision Records

Short records of decisions that shaped BookEasy: the context, what we chose and what it costs us.
Format: [Michael Nygard's ADR template](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions).

| #                                                         | Decision                                                            | Status   |
| --------------------------------------------------------- | ------------------------------------------------------------------- | -------- |
| [0001](0001-monorepo-pnpm-turborepo.md)                   | Monorepo with pnpm workspaces + Turborepo                           | Accepted |
| [0002](0002-pin-tooling-versions.md)                      | Pin TypeScript 6.0 and Prisma 7.10 instead of the newest majors     | Accepted |
| [0003](0003-same-origin-api-proxy.md)                     | Browser talks only to the web origin; Next.js proxies `/api/*`      | Accepted |
| [0004](0004-liveness-vs-readiness.md)                     | Separate liveness and readiness health checks                       | Accepted |
| [0005](0005-jwt-with-rotating-refresh-tokens.md)          | Short-lived JWTs with rotating, httpOnly refresh tokens             | Accepted |
| [0006](0006-row-level-multi-tenancy.md)                   | Row-level multi-tenancy with a membership guard                     | Accepted |
| [0007](0007-schedule-in-local-time-bookings-in-utc.md)    | Working hours in local wall-clock time; instants in UTC             | Accepted |
| [0008](0008-exclusion-constraint-and-pure-slot-engine.md) | Double bookings prevented by the database; pure slot engine         | Accepted |
| [0009](0009-booking-lifecycle-and-stats-definitions.md)   | Booking lifecycle in one table; stats with written-down definitions | Accepted |
| [0010](0010-email-notifications.md)                       | Booking emails through a queue, over plain SMTP                     | Accepted |
| [0011](0011-billing-with-stripe-and-a-local-sandbox.md)   | Billing with Stripe, and a local Stripe sandbox                     | Accepted |
| [0012](0012-customer-payments.md)                         | Customers paying businesses: card when booking, or at the business  | Accepted |
