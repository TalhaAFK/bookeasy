-- Existing businesses keep getting booking emails: start with an owner's login email.
-- (Logins that aren't addresses, like the local test accounts, are left empty.)
UPDATE "businesses" AS b
SET "email" = u."email"
FROM "memberships" AS m
JOIN "users" AS u ON u."id" = m."user_id"
WHERE m."business_id" = b."id"
  AND m."role" = 'OWNER'
  AND b."email" IS NULL
  AND u."email" LIKE '%_@_%._%';
