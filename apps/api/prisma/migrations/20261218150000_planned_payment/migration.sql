-- How a customer paying at the business said they'll pay (ADR 0012).

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "planned_paid_via" "PaidVia";

