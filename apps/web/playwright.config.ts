import { defineConfig, devices } from '@playwright/test';

const isCI = !!process.env.CI;

/**
 * End-to-end tests drive the real web app, API and database through a browser.
 * Locally they reuse `pnpm dev` if it's running; CI starts the production builds.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // The dashboard must work on the phones small business owners actually use.
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      // The Stripe stand-in; the billing test pays on its checkout page.
      command: 'pnpm --filter @bookeasy/pay-sandbox start',
      url: 'http://localhost:8026/sandbox/version',
      cwd: '../..',
      reuseExistingServer: !isCI,
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @bookeasy/api start',
      url: 'http://localhost:4000/health/ready',
      cwd: '../..',
      reuseExistingServer: !isCI,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @bookeasy/web start',
      url: 'http://localhost:3000',
      cwd: '../..',
      reuseExistingServer: !isCI,
      timeout: 60_000,
    },
  ],
});
