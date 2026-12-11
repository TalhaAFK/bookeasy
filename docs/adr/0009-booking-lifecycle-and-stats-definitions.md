# 0009 — Booking lifecycle in one table; stats with written-down definitions

**Status:** Accepted · 2026-12-11

## Context

The dashboard lets owners and staff confirm, cancel, complete, mark no-show and reschedule
bookings, and shows bookings per week, a no-show rate and a revenue estimate. Three things can
go wrong quietly:

- **Status changes that make no sense**: reopening a cancelled booking (its time may have been
  rebooked since), or marking a booking a no-show before it has started. If the API and the UI
  each have their own idea of what's allowed, they drift apart.
- **Numbers nobody can explain.** "No-show rate" can mean several things. A stat that changes
  meaning when someone reads the code is worse than none.
- **History rewritten by later edits**: if revenue is computed from the service's current
  price, raising a price changes last month's revenue.

## Decision

- **One transition table** (`BOOKING_TRANSITIONS` in `packages/shared`) is used by the API to
  reject invalid changes (409) and by the dashboard to show only the buttons that will work.
  - PENDING → CONFIRMED or CANCELLED (or straight to an outcome, if the owner never confirmed).
  - CONFIRMED → CANCELLED, COMPLETED or NO_SHOW.
  - COMPLETED ↔ NO_SHOW, to correct a mis-click.
  - CANCELLED is final.
  - COMPLETED and NO_SHOW only once the appointment has started.
  - Only PENDING or CONFIRMED bookings that haven't started can be rescheduled.
- **Concurrent changes are safe.** Status updates are conditional on the status that was
  checked (`UPDATE … WHERE id = ? AND status = ?`), so two people clicking at once can't both
  win. A reschedule goes through the same slot engine and exclusion constraint as a new
  booking ([ADR 0008](0008-exclusion-constraint-and-pure-slot-engine.md)), with the booking's
  own current time treated as free.
- **Bookings snapshot their price** (`price_minor`) when they're made. The migration backfills
  existing rows from the current service price, the best information available for them.
  `cancelled_at` records when a booking was cancelled; a CHECK keeps it in step with the status.
- **Stats definitions** (also shown on the stats page):
  - Weeks run Monday to Monday **in the business's time zone**. Postgres groups with
    `date_trunc('week', start_at AT TIME ZONE tz)`; empty weeks are filled in with zeros.
  - _Bookings_ excludes cancellations.
  - _No-show rate_ = no-shows ÷ (completed + no-shows). It counts only bookings whose outcome
    was recorded: a past booking still marked CONFIRMED is unknown, not a success.
  - _Revenue estimate_ = the snapshotted price of completed, confirmed and pending bookings.
    No-shows and cancellations are excluded. Payments aren't tracked, so it's an estimate.
- **Manual bookings** (phone calls, walk-ins) use the same slot rules minus the minimum notice,
  are confirmed at once, and may have a phone number instead of an email. Customers without an
  email are matched by phone so regulars aren't duplicated.

## Consequences

- Adding a status or changing a rule is a one-file change, covered by unit tests in `shared`
  and integration tests in the API.
- Aggregation happens in SQL, so the stats endpoint does the same amount of work whatever the
  number of bookings. The raw query is parameterised; there is no string building.
- Matching phone-only customers by number merges two people who share a phone (for example
  family members). That's acceptable for the MVP; customer editing can come later.
- Owners must mark outcomes for the no-show rate to mean anything. The stats page says how many
  bookings have a recorded outcome, so the rate's basis is always visible.
