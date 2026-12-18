-- One person can take appointments in several businesses (an owner with two shops, or a
-- stylist who also runs their own). A staff profile was unique per user; it is now unique per
-- user within a business. Safe on existing data: the old rule was stricter.
DROP INDEX "staff_members_user_id_key";

-- Also serves the access guard's lookup by (business, user).
CREATE UNIQUE INDEX "staff_members_business_id_user_id_key" ON "staff_members"("business_id", "user_id");
