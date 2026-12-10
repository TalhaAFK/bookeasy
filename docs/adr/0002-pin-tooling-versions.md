# 0002 — Pin TypeScript 6.0 and Prisma 7.10 instead of the newest majors

**Status:** Accepted · 2026-12-10

## Context

On npm, `typescript@latest` is 7.0 (the native Go compiler) and `prisma@latest` points to an
8.0 release candidate. Checking peer dependencies:

- `typescript-eslint` supports `typescript >=4.8.4 <6.1.0`; `ts-jest` supports `<7`.
- The NestJS 12 CLI itself depends on `typescript ~6.0.2`.
- Prisma 8 is not a stable release yet.

## Decision

Use **TypeScript ~6.0** and **Prisma 7.10** (latest stable). Everything else uses current majors:
Node 24 LTS, NestJS 12, Next.js 16, React 19, ESLint 10, Jest 30, Zod 4.

NestJS 12 is used even though `nestjs-zod` hasn't added support yet: every other plugin we need
(swagger, config, throttler, bullmq, jwt, pino, sentry) supports it, and the Zod validation pipe
we need is ~25 lines we write ourselves (M2).

## Consequences

- Lint, tests and builds run on versions the tooling officially supports.
- Revisit when typescript-eslint and ts-jest support TS 7 (faster type-checking in CI) and when
  Prisma 8 is stable.
