// Imported first by billing.int-spec.ts, before the app module reads the environment:
// small Free limits, so the suite can reach them.
process.env.FREE_PLAN_MAX_STAFF = '2';
process.env.FREE_PLAN_MONTHLY_BOOKINGS = '2';
