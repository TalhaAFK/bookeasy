# 0007 — Working hours in local wall-clock time; instants in UTC

**Status:** Accepted · 2026-12-10

## Context

"Open 10:00–20:00 on Mondays" is a rule about the clock on the salon's wall, not a fixed UTC
time. Pakistan has no daylight saving today, but businesses elsewhere do, and Pakistan has
used DST before (most recently 2008–2009). Bookings and leave, on the other hand, are specific moments.

## Decision

- Each business has an IANA time zone (default `Asia/Karachi`).
- **Working hours** are rows of `(weekday, start_minute, end_minute)` in that local time. Several
  rows on a day express breaks; no rows means a day off. A whole week is replaced atomically
  with `PUT`, validated by one shared Zod schema that rejects overlaps.
- **Time off** and (from M3) **bookings** are `timestamptz` instants, stored and returned in UTC.
  The browser converts a chosen local date to an instant in the business's zone (Luxon) and
  sends it with an explicit offset; the API rejects timestamps without one.
- The slot engine (M3) expands the weekly rules into concrete UTC intervals for each date,
  which is where DST transitions are handled.

## Consequences

- Owners edit hours the way they think about them, and a DST change never shifts opening times.
- Every display of an instant must format it in the business's zone, not the viewer's.
- Overnight shifts (e.g. 22:00–02:00) need two rows; acceptable for the target businesses.
