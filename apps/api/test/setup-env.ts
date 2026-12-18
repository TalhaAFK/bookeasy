// Runs before any test file is imported. ConfigModule reads the environment when
// app.module.ts is first imported, so variables must be set here, not in beforeAll.

// Trust X-Forwarded-For so each test client can present its own IP to the rate limiter.
process.env.TRUST_PROXY_HOPS = '1';
// Own queue namespace: a dev server's worker on the same Redis never takes the tests' jobs.
process.env.QUEUE_PREFIX = 'bookeasy-test';
