// Runs before any test file is imported. ConfigModule reads the environment when
// app.module.ts is first imported, so variables must be set here, not in beforeAll.

// Trust X-Forwarded-For so each test client can present its own IP to the rate limiter.
process.env.TRUST_PROXY_HOPS = '1';
// Own queue namespace: a dev server's worker on the same Redis never takes the tests' jobs.
process.env.QUEUE_PREFIX = 'bookeasy-test';
// Billing on, with the Stripe client replaced by FakeStripe (helpers.ts), so nothing leaves
// the machine. Free limits high enough that other suites never meet them; billing.int-spec
// lowers them.
process.env.STRIPE_SECRET_KEY = 'sk_test_integration';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_integration';
process.env.STRIPE_PRICE_PRO = 'price_integration_pro';
process.env.STRIPE_API_URL = '';
process.env.FREE_PLAN_MAX_STAFF = '100';
process.env.FREE_PLAN_MONTHLY_BOOKINGS = '1000';
