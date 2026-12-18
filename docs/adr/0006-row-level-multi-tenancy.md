# 0006 — Row-level multi-tenancy with a membership guard

**Status:** Accepted · 2026-12-10

## Context

Every business's data must be invisible to every other business. Options: a database (or
schema) per tenant, Postgres row-level security, or a `business_id` column checked by the API.

## Decision

- Every tenant-owned row carries `business_id`; a `memberships` table links users to
  businesses with a role (`OWNER` or `STAFF`).
- Business-scoped routes live under `/businesses/:businessId/…`. `BusinessAccessGuard` runs
  before any handler: it loads the caller's membership, enforces `@Roles(...)`, and blocks
  deactivated staff. Non-members get **404, not 403**, so ids of other businesses can't be
  probed.
- Services look up child records with `WHERE id = ? AND business_id = ?`, so an id from
  another tenant behaves exactly like a missing one — even through the caller's own business.
- Finer rules live in the service layer: staff can change only **their own** hours and time off.

## Consequences

- One database and one migration path; simple to run on free hosting.
- Isolation depends on every query including `business_id`. Integration tests attack it
  directly (cross-tenant reads, writes and foreign ids). Postgres row-level security would
  add a second layer and is listed under "what I'd do next".
- A user can belong to several businesses with a different role in each (for example, the
  owner of two shops, or a stylist who also runs their own). The role is checked per business
  on every request, and the dashboard has a business switcher. _(Updated 2026-12-11: at first
  the dashboard opened only the first business, and a staff profile was unique per user, which
  blocked an owner who takes appointments from creating a second business.)_ _(Updated
  2026-12-16: only owners add or switch businesses. A login that is staff only, in every
  business it belongs to, can't create one; the API answers 403 and the dashboard hides the
  picker and "Add a business".)_
