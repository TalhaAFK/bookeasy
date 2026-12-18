# 0010 — Booking emails through a queue, over plain SMTP

**Status:** Accepted · 2026-12-18

## Context

Customers need a confirmation, cancellation and reminder emails, and a way to cancel without an
account; businesses need to hear about new bookings and customer cancellations. Sending must not
slow down or fail a booking, reminders must go out once even if a process restarts, and during
development no email may reach a real person, while switching to a real provider stays trivial.

## Decision

- **SMTP only, through Nodemailer.** Locally the API talks to **Mailpit** (`localhost:1025`, inbox
  UI on `:8025`), which accepts everything and delivers nothing. Gmail, Brevo or any other
  provider is five environment variables (`SMTP_HOST/PORT/SECURE/USER/PASS`, `MAIL_FROM`); no
  provider SDK, so no code change to switch. Tests swap the transport for an in-memory one.
- **BullMQ on the existing Redis.** Booking code queues a job after its database write and never
  waits for it, so a booking succeeds even if Redis or the mail server is down. Jobs carry only a
  booking id; the worker re-reads the booking, so an email always describes its current state and
  stale jobs (a reminder for a time that has since moved) do nothing. Failed sends retry with
  exponential backoff for about five minutes. The worker runs in the API process (one process on
  the free host); `EMAIL_WORKER=false` turns it off for a separate worker later.
- **Reminders:** a delayed job per booking, `REMINDER_LEAD_MINUTES` (24 h) before the start, with a
  deterministic job id. A **sweeper** every 15 minutes re-queues any due reminder that isn't in the
  queue (Redis flushed, booking made while Redis was down). The worker **claims** a reminder with
  a conditional update of `reminderSentAt` before sending, so the delayed job and the sweeper's
  copy can't both send, and releases the claim if sending fails. Bookings made or moved inside the
  24-hour window get no reminder: their confirmation or "moved" email is recent enough.
- **Manage link:** `/booking/<token>`, where `token = HMAC(key, bookingId)` and the key is derived
  from `JWT_ACCESS_SECRET` with its own label. Any email, days later, can rebuild the link; the
  database still stores only `SHA-256(token)`, so a database leak exposes no working links. Rows
  from before this change (random tokens nobody holds) are switched to the derived hash the first
  time an email needs their link. The booking id is generated in the API (UUIDv7, like Prisma's)
  because the token is needed in the same insert.
- **Who gets what:** customer emails come "from" `<Business> via BookEasy` and reply to the
  business email; business emails go to the business email (it starts as the owner's login email)
  and to the staff member the booking is with. The business isn't emailed about changes it made
  itself.

## Consequences

- Delivery is at-least-once for event emails (a crash between sending and acknowledging can repeat
  one) and effectively once for reminders (claimed in the database).
- Rotating `JWT_ACCESS_SECRET` invalidates manage links in emails already sent. Acceptable for an
  MVP; a separate `MANAGE_LINK_SECRET` can be split out if rotation becomes routine.
- Real deliverability (SPF, DKIM, a verified sender) is the provider's job and is set up at
  deployment (M8).
