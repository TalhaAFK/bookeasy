import { expect, test } from '@playwright/test';

const SANDBOX = process.env.PAY_SANDBOX_URL ?? 'http://localhost:8026';

/**
 * The whole upgrade, with the payments sandbox (a Stripe stand-in) playing Stripe: checkout,
 * a declined card, payment, the webhook that switches the plan, and cancelling in the portal.
 */
test('an owner upgrades to Pro with a test card, then cancels in the billing portal', async ({
  page,
}) => {
  const id = Math.random().toString(36).slice(2, 8);
  const email = `payer-${id}@example.com`;

  await page.goto('/register');
  await page.getByLabel('Your name').fill('Nadia Raza');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard\/onboarding$/);
  await page.getByLabel('Business name').fill(`Nadia Nails ${id}`);
  await page.getByRole('button', { name: 'Create my booking page' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Nadia' })).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Dashboard' })
    .getByRole('link', { name: 'Billing' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible();
  await expect(page.getByLabel('Free plan').getByText('Current plan')).toBeVisible();
  await expect(page.getByText('Test mode: payments are simulated')).toBeVisible();
  await expect(page.getByLabel('Pro plan')).toContainText('$15');

  // Off to the payment page.
  await page.getByRole('button', { name: 'Upgrade to Pro' }).click();
  await expect(page).toHaveURL(new RegExp(`^${SANDBOX}/checkout/cs_test_`));
  await expect(page.getByLabel('Email')).toHaveValue(email);

  // A declined card first, then one that works.
  await page.getByLabel('Card number').fill('4000 0000 0000 0002');
  await page.getByLabel('Expiry (MM / YY)').fill('12 / 34');
  await page.getByLabel('CVC').fill('123');
  await page.getByRole('button', { name: 'Subscribe' }).click();
  await expect(page.getByRole('alert')).toHaveText('Your card was declined.');
  await page.getByLabel('Card number').fill('4242 4242 4242 4242');
  await page.getByRole('button', { name: 'Subscribe' }).click();

  // Back in BookEasy: the webhook has (or soon will have) moved the business to Pro.
  await expect(page).toHaveURL(/\/dashboard\/billing$/);
  await expect(page.getByText("Payment received: you're on Pro")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel('Pro plan').getByText('Current plan')).toBeVisible();
  await expect(page.getByText(/^Renews on /)).toBeVisible();

  // The sandbox recorded the declined attempt and the payment.
  const state = (await (await page.request.get(`${SANDBOX}/sandbox/state`)).json()) as {
    customers: Record<string, { id: string; email: string }>;
    charges: Record<string, { customer: string; status: string; amount: number }>;
  };
  const customer = Object.values(state.customers).find((c) => c.email === email)!;
  const charges = Object.values(state.charges).filter((c) => c.customer === customer.id);
  expect(charges.map((c) => c.status).sort()).toEqual(['failed', 'succeeded']);

  // Cancel in the billing portal: Pro stays until the end of the period.
  await page.getByRole('button', { name: 'Manage billing' }).click();
  await expect(page).toHaveURL(new RegExp(`^${SANDBOX}/portal/`));
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Cancel plan' }).click();
  await expect(page.getByText(/^Cancels on .* You keep Pro until then\.$/)).toBeVisible();
  await page.getByRole('link', { name: '← Return to BookEasy' }).click();

  await expect(page).toHaveURL(/\/dashboard\/billing$/);
  await expect(page.getByText(/^Cancelled: you keep Pro until /)).toBeVisible({ timeout: 20_000 });
});
