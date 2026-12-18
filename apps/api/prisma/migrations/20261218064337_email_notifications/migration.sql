-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "reminder_sent_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "email" TEXT;

-- CreateIndex
CREATE INDEX "bookings_start_at_idx" ON "bookings"("start_at");
