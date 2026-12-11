-- M4: booking management.

-- Where a booking came from.
CREATE TYPE "BookingSource" AS ENUM ('WEB', 'ASSISTANT', 'DASHBOARD');

ALTER TABLE "bookings"
  ADD COLUMN "source" "BookingSource" NOT NULL DEFAULT 'WEB',
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(3);

-- Price snapshot. Adding a NOT NULL column without a default fails on a table with rows, so:
-- add it nullable, backfill existing bookings from their service's current price (the best
-- information available for them), then require it.
ALTER TABLE "bookings" ADD COLUMN "price_minor" INTEGER;
UPDATE "bookings" b SET "price_minor" = s."price_minor" FROM "services" s WHERE s."id" = b."service_id";
UPDATE "bookings" SET "cancelled_at" = "updated_at" WHERE "status" = 'CANCELLED';
ALTER TABLE "bookings"
  ALTER COLUMN "price_minor" SET NOT NULL,
  ADD CONSTRAINT "bookings_price_non_negative" CHECK ("price_minor" >= 0),
  -- cancelled_at is set exactly when the booking is cancelled.
  ADD CONSTRAINT "bookings_cancelled_at_matches_status"
    CHECK (("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL));

-- Phone-only customers. The unique (business_id, email) index still applies to real emails;
-- Postgres treats NULLs as distinct, so any number of customers can have no email.
ALTER TABLE "customers" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "customers"
  ADD CONSTRAINT "customers_email_or_phone" CHECK ("email" IS NOT NULL OR "phone" IS NOT NULL);
