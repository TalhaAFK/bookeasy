# 0001 — Monorepo with pnpm workspaces + Turborepo

**Status:** Accepted · 2026-12-10

## Context

BookEasy has a Next.js frontend, a NestJS API and code both need (validation schemas, types,
plan limits). Keeping them in separate repos means publishing the shared code as a package and
coordinating versions across PRs.

## Decision

One repository: `apps/web`, `apps/api`, `packages/shared`, linked with **pnpm workspaces**
(`workspace:*` dependencies). **Turborepo** runs `build`, `lint`, `typecheck` and `test` across
packages in dependency order (`^build` builds `shared` first) and caches results by input hash.

## Consequences

- A change to an API contract and its frontend usage lands in one PR, checked by one CI run.
- pnpm's strict `node_modules` stops packages using dependencies they didn't declare.
- Turbo's cache skips unchanged packages locally and in Docker builds; `turbo prune` produces a
  minimal workspace per Docker image.
- Cost: more root-level config (workspace, turbo.json, shared tsconfig/eslint base) than a single app.
