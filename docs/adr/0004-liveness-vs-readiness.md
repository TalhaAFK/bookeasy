# 0004 — Separate liveness and readiness health checks

**Status:** Accepted · 2026-12-10

## Context

Hosting platforms poll a health endpoint to decide whether to restart a container or send it
traffic. If that endpoint checks the database, a short database outage makes the platform
restart perfectly healthy API containers — which doesn't fix the database and adds cold starts.

## Decision

- `GET /health` (**liveness**): returns `{status: "ok"}` without touching dependencies.
- `GET /health/ready` (**readiness**): pings Postgres and Redis, each with a 2-second timeout;
  returns 503 and names the failing dependency.
  Both are excluded from the `/api/v1` prefix, rate limiting and request logging.

## Consequences

- Platform restarts only happen when the process is actually stuck.
- Readiness doubles as a quick diagnostic (`{"checks":{"database":"error","redis":"ok"}}`).
- Written by hand (~40 lines) instead of `@nestjs/terminus`, so the response shape matches the
  shared `HealthResponse` schema and the behavior is easy to explain.
