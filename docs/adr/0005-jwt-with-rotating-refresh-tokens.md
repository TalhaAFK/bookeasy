# 0005 — Short-lived JWTs with rotating, httpOnly refresh tokens

**Status:** Accepted · 2026-12-10

## Context

The dashboard needs to stay signed in for days without keeping a long-lived credential where
JavaScript can read it. Options: server sessions, Auth.js, or our own JWT access + refresh tokens.
The API and web app are separate deployments (Render and Vercel), and the brief asks for
email/password with JWT access and refresh tokens and role-based access.

## Decision

- **Access token:** HS256 JWT, 15 minutes, held **only in memory** in the browser and sent as
  `Authorization: Bearer`. Stateless to verify, so every request avoids a session lookup.
- **Refresh token:** 256 random bits, 7 days, in an **httpOnly, SameSite=Lax** cookie scoped to
  `/api/v1/auth`. The database stores only its **SHA-256 hash**.
- **Rotation with reuse detection:** each refresh revokes the presented token and issues a new
  one in the same _family_. Presenting a revoked token means a copy exists elsewhere, so the
  whole family is revoked. A conditional `UPDATE … WHERE revoked_at IS NULL` makes concurrent
  refreshes with the same token race-safe.
- **Passwords:** argon2id. Unknown emails are checked against a dummy hash so response time
  and message don't reveal which emails are registered.
- **Secure by default:** a global guard requires a valid token on every route; public routes
  opt out with `@Public()`. Login and register are limited to 10 requests/minute per IP.
- **Browser:** the cookie is first-party because the web app proxies `/api/*` (ADR 0003).
  Refreshes are de-duplicated in the tab and serialised across tabs with the Web Locks API;
  otherwise two tabs refreshing with the same cookie would trip reuse detection.

## Consequences

- An XSS bug could use the in-memory token for up to 15 minutes but can't steal a credential
  that outlives the page. CSRF against `/refresh` is blocked by SameSite=Lax plus the POST.
- Access tokens can't be revoked before they expire; logout revokes the refresh family, so
  the worst case is 15 minutes. A deny-list in Redis would close that gap if needed.
- A full page load costs one refresh request to restore the session.
- We own this code instead of a library; it is covered by integration tests for rotation,
  reuse detection, logout, enumeration resistance and rate limiting.
