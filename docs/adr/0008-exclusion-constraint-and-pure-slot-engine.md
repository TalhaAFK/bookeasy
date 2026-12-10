# 0008 — Double bookings prevented by the database; slots from a pure engine

**Status:** Accepted · 2026-12-11

## Context

"No double bookings" is the promise customers and owners rely on most. Checking availability in
application code and then inserting is a classic race: two customers can both see 10:00 as free,
both pass the check, and both insert. Locking rows or serialising requests in Node would work on one
instance but not across several, and is easy to get subtly wrong.

Separately, availability logic (working hours, breaks, buffers, lead time, the booking window, time
zones and DST) is needed in three places: the availability endpoint, booking validation, and the AI
assistant in M7. Mixed with database queries it would be slow to test and easy to let drift.

## Decision

- **The database enforces non-overlap.** `bookings` has an exclusion constraint:
  `EXCLUDE USING gist (staff_id WITH =, tstzrange(start_at, blocked_until, '[)') WITH &&) WHERE (status <> 'CANCELLED')`
  (with the `btree_gist` extension). `blocked_until` is stored — end plus the service's buffer —
  because an expression over `timestamptz + interval` isn't immutable and can't be indexed.
  Half-open ranges let back-to-back bookings touch.
- **The violation becomes a 409.** Prisma 7 with the pg adapter reports it as `P2039`; the API
  matches the underlying SQLSTATE `23P01` (`isOverlapViolation`). For "any staff" the next free
  person is tried before giving up.
- **The slot engine is a pure function** (`apps/api/src/slots/slot-engine.ts`): schedules, busy
  periods and `now` in, UTC slot starts (with the staff free at each) out. Callers load data; the
  engine decides. Bookings are re-validated with it, so clients can only book offered slots.

## Consequences

- Correct under any concurrency and any number of API instances; the integration suite proves it
  with ten simultaneous requests (and the test fails if the constraint is removed).
- The rule lives in raw SQL in a migration, outside Prisma's schema language — documented here and
  in `schema.prisma` so it isn't lost. Prisma's drift check ignores it, so it doesn't fight migrations.
- The engine has fast, exhaustive unit tests, including DST transitions, and M7 can reuse it as-is.
- Availability is computed per request (no cache). That's cheap at small-business scale; caching
  can be added later behind the same function.
