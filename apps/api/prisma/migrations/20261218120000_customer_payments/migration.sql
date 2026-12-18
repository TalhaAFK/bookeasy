-- Customer payments: card payments when booking, and paid/unpaid tracking (ADR 0012).

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('ONLINE', 'AT_VISIT');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID', 'PAID', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaidVia" AS ENUM ('CARD_ONLINE', 'CASH', 'CARD', 'BANK_TRANSFER');

-- CreateEnum
CREATE TYPE "OnlinePayments" AS ENUM ('OFF', 'OPTIONAL', 'REQUIRED');

-- AlterEnum
ALTER TYPE "BookingStatus" ADD VALUE 'AWAITING_PAYMENT';

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "hold_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "paid_at" TIMESTAMPTZ(3),
ADD COLUMN     "paid_via" "PaidVia",
ADD COLUMN     "payment_method" "PaymentMethod" NOT NULL DEFAULT 'AT_VISIT',
ADD COLUMN     "payment_status" "PaymentStatus" NOT NULL DEFAULT 'UNPAID',
ADD COLUMN     "refunded_at" TIMESTAMPTZ(3),
ADD COLUMN     "stripe_checkout_session_id" TEXT,
ADD COLUMN     "stripe_payment_intent_id" TEXT;

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "online_payments" "OnlinePayments" NOT NULL DEFAULT 'OFF',
ADD COLUMN     "stripe_account_id" TEXT,
ADD COLUMN     "stripe_account_ready" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "bookings_stripe_checkout_session_id_key" ON "bookings"("stripe_checkout_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_stripe_payment_intent_id_key" ON "bookings"("stripe_payment_intent_id");

-- CreateIndex
CREATE INDEX "bookings_status_hold_expires_at_idx" ON "bookings"("status", "hold_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "businesses_stripe_account_id_key" ON "businesses"("stripe_account_id");


-- Bookings from before payments were tracked: a completed appointment was paid for (how isn't
-- known, so paid_via stays empty). Everything else starts unpaid.
UPDATE "bookings" SET "payment_status" = 'PAID', "paid_at" = "end_at" WHERE "status" = 'COMPLETED';

-- An online payment always says how it was paid; an unpaid booking never does.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_paid_via_check"
  CHECK ("payment_status" = 'PAID' OR "payment_status" = 'REFUNDED' OR "paid_via" IS NULL);
