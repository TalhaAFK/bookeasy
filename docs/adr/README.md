# Architecture Decision Records

Short records of decisions that shaped BookEasy: the context, what we chose and what it costs us.
Format: [Michael Nygard's ADR template](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions).

| #                                       | Decision                                                        | Status   |
| --------------------------------------- | --------------------------------------------------------------- | -------- |
| [0001](0001-monorepo-pnpm-turborepo.md) | Monorepo with pnpm workspaces + Turborepo                       | Accepted |
| [0002](0002-pin-tooling-versions.md)    | Pin TypeScript 6.0 and Prisma 7.10 instead of the newest majors | Accepted |
| [0003](0003-same-origin-api-proxy.md)   | Browser talks only to the web origin; Next.js proxies `/api/*`  | Accepted |
| [0004](0004-liveness-vs-readiness.md)   | Separate liveness and readiness health checks                   | Accepted |
