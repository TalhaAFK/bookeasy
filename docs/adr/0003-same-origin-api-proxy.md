# 0003 — Browser talks only to the web origin; Next.js proxies `/api/*`

**Status:** Accepted · 2026-12-10

## Context

The web app (Vercel) and API (Render) live on different domains. Auth uses an httpOnly refresh
token cookie. If the browser called the API's domain directly, that cookie would be a
**third-party cookie** (needs `SameSite=None`, blocked by some browsers and privacy settings) and
every request would need CORS preflights.

## Decision

The browser only calls `https://<web>/api/...`. A Next.js **rewrite** forwards `/api/:path*` to
`API_INTERNAL_URL`. Cookies are first-party with `SameSite=Lax`. The API still enables CORS for
the web origin (for tools and direct calls) but the main path doesn't rely on it.

## Consequences

- Simple, robust cookie auth; no CORS preflights on the main path.
- One extra network hop through Vercel's edge (small latency cost).
- Rewrite destinations are resolved at build time, so `API_INTERNAL_URL` must be set when the web
  app is built (Docker build arg / Vercel env var).
