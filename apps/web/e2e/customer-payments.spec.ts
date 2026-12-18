import { expect, request, type APIRequestContext, type Page, test } from '@playwright/test';

const API = 'http://localhost:4000/api/v1';
const SANDBOX = process.env.PAY_SANDBOX_URL ?? 'http://localhost:8026';

/** A new owner with a one-service business open every day 09:00–21:00, set up through the API. */
async function newSalon(request: APIRequestContext, id: string) {
  const email = `owner-${id}@example.com`;
  const password = 'correct-horse-battery';
  const register = await request.post(`${API}/auth/register`, {
    data: { name: 'Rabia Malik', email, password },
  });
  expect(register.ok()).toBeTruthy();
  const headers = { authorization: `Bearer ${(await register.json()).accessToken}` };
  const call = async (method: 'post' | 'put', path: string, data: object) => {
    const res = await request[method](`${API}${path}`, { headers, data });
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBeTruthy();
    return res.json();
  };
  const slug = `rabia-${id}`;
  const business = await call('post', '/businesses', {
    name: `Rabia Beauty ${id}`,
    slug,
    minLeadMinutes: 0,
  });
  const service = await call('post', `/businesses/${business.id}/services`, {
    name: 'Facial',
    durationMinutes: 30,
    priceMinor: 150_000,
  });
  const staff = await (
    await request.get(`${API}/businesses/${business.id}/staff`, { headers })
  ).json();
  await call('put', `/businesses/${business.id}/staff/${staff[0].id}/services`, {
    serviceIds: [service.id],
  });
  await call('put', `/businesses/${business.id}/staff/${staff[0].id}/hours`, {
    intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '09:00', end: '21:00' })),
  });
  return { email, password, slug };
}

async function pickFirstTime(page: Page) {
  await page.getByRole('button', { name: 'Facial' }).click();
  const days = page.getByRole('group', { name: 'Day' }).getByRole('button');
  const times = page.getByRole('group', { name: 'Time' });
  for (let i = 0; i < 7; i++) {
    await days.nth(i).click();
    await expect(times.or(page.getByText('No free times on this day'))).toBeVisible();
    if (await times.isVisible()) break;
  }
  await times.getByRole('button').first().click();
}

/**
 * Card payments end to end, with the payments sandbox playing Stripe Connect: the owner sets up
 * a payment account, a customer pays by card (after a declined card), the owner sees it paid,
 * and a customer who pays at the business is marked paid in cash.
 */
test('a customer pays by card when booking; another pays at the business in cash', async ({
  page,
}, testInfo) => {
  const id = `${testInfo.project.name}-${Date.now().toString(36)}`;
  // Set up through the API in its own context: page.request shares the browser's cookies, and the
  // sign-up's session cookie would log the browser in before the test does.
  const api = await request.newContext();
  const salon = await newSalon(api, id);
  await api.dispose();

  // The owner sets up card payments in Settings.
  await page.goto('/login');
  await page.getByLabel('Email').fill(salon.email);
  await page.getByLabel('Password').fill(salon.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Rabia' })).toBeVisible();
  await page.goto('/dashboard/settings');
  await expect(page.getByRole('radio', { name: /Card required/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Set up card payments' }).click();
  await expect(page).toHaveURL(new RegExp(`^${SANDBOX}/connect/`));
  await page.getByRole('button', { name: 'Agree and finish setup' }).click();
  await expect(page).toHaveURL(/\/dashboard\/settings\?payments=connected$/);
  await expect(page.getByText('Your payment account is ready to take card payments.')).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('radio', { name: /Customer chooses/ }).check();
  await expect(page.getByText('Payment settings saved')).toBeVisible();

  // A customer books and pays by card.
  const customer = `ali-${id}@example.com`;
  await page.goto(`/b/${salon.slug}`);
  await pickFirstTime(page);
  await page.getByLabel('Your name').fill('Ali Raza');
  await page.getByLabel('Email').fill(customer);
  await page.getByRole('radio', { name: /Pay now by card/ }).check();
  await page.getByRole('button', { name: /Continue to payment/ }).click();
  await expect(page).toHaveURL(new RegExp(`^${SANDBOX}/checkout/cs_test_`));
  await expect(page.getByText(`Pay Rabia Beauty ${id}`)).toBeVisible();
  await page.getByLabel('Card number').fill('4000 0000 0000 0002');
  await page.getByLabel('Expiry (MM / YY)').fill('12 / 34');
  await page.getByLabel('CVC').fill('123');
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByRole('alert')).toHaveText('Your card was declined.');
  await page.getByLabel('Card number').fill('4242 4242 4242 4242');
  await page.getByRole('button', { name: /^Pay / }).click();

  // Back on the customer's booking page: confirmed and paid.
  await expect(page).toHaveURL(/\/booking\/[\w-]+\?paid=1$/);
  await expect(page.getByText(/^Paid .* online by card$/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();

  // Another customer pays at the business.
  await page.goto(`/b/${salon.slug}`);
  await pickFirstTime(page);
  await page.getByLabel('Your name').fill('Hina Shah');
  await page.getByLabel('Email').fill(`hina-${id}@example.com`);
  await page.getByRole('radio', { name: /^Cash/ }).check();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByRole('heading', { name: "You're booked!" })).toBeVisible();

  // The owner sees who has paid, and records the cash payment.
  await page.goto('/dashboard/bookings');
  const ali = page.getByRole('listitem').filter({ hasText: 'Ali Raza' });
  const hina = page.getByRole('listitem').filter({ hasText: 'Hina Shah' });
  // Both took the first free time: today if the salon is still open, otherwise a later day.
  await expect(ali.or(page.getByText('No bookings today.')).first()).toBeVisible();
  if (!(await ali.isVisible())) await page.getByRole('button', { name: 'Upcoming' }).click();
  await expect(ali.getByText('Paid · Card (online)')).toBeVisible();
  await expect(hina.getByText('Unpaid · will pay cash')).toBeVisible();
  await hina.getByRole('button', { name: 'Mark as paid: Hina Shah' }).click();
  await page.getByRole('button', { name: 'Cash (their choice)' }).click();
  await expect(hina.getByText('Paid · Cash')).toBeVisible();

  // The sandbox shows the card payment going to this business.
  await page.goto(`${SANDBOX}/#accounts`);
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: `Rabia Beauty ${id}` })
      .getByText('taking payments'),
  ).toBeVisible();
});
