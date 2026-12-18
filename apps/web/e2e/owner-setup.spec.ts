import { expect, type Page, test } from '@playwright/test';

/**
 * Opens a dashboard page from the main navigation and waits until it has rendered.
 *
 * The link is scoped to the nav landmark because the overview's setup checklist also has links
 * whose names contain "services" and "staff". Waiting for the heading matters: navigation is
 * client-side and the previous page stays in the DOM (hidden) afterwards, so a locator used too
 * early can latch onto the old page's button (both Services and Staff have "Edit" buttons).
 */
async function openPage(page: Page, link: string, heading: string | RegExp = link) {
  await page
    .getByRole('navigation', { name: 'Dashboard' })
    .getByRole('link', { name: link })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
}

test('a new owner signs up, creates a business and sets it up for bookings', async ({ page }) => {
  const id = Math.random().toString(36).slice(2, 8);

  // Sign up
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Sana Malik');
  await page.getByLabel('Email').fill(`owner-${id}@example.com`);
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();

  // Onboarding: the slug is suggested from the name
  await expect(page).toHaveURL(/\/dashboard\/onboarding$/);
  await page.getByLabel('Business name').fill(`Sana Studio ${id}`);
  await expect(page.getByLabel('Booking page address')).toHaveValue(`sana-studio-${id}`);
  await page.getByRole('button', { name: 'Create my booking page' }).click();

  await expect(page.getByRole('heading', { name: 'Welcome, Sana' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: /To do\s*Add the services you offer/ }),
  ).toBeVisible();

  // Add a service, entering the price in rupees
  await openPage(page, 'Services');
  await page.getByRole('button', { name: 'Add service' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Haircut');
  await dialog.getByLabel('Duration (minutes)').fill('30');
  await dialog.getByLabel('Price (Rs)').fill('800');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: 'Haircut' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /800/ })).toBeVisible();

  // Assign it to the owner's own staff profile
  await openPage(page, 'Staff');
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: 'Haircut' }).check();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('listitem').getByText('Haircut')).toBeVisible();

  // Monday hours with a lunch break
  await openPage(page, 'Hours & time off');
  await page.getByRole('button', { name: 'Add hours' }).first().click();
  await page.getByLabel('Monday start').fill('09:00');
  await page.getByLabel('Monday end').fill('13:00');
  await page.getByRole('button', { name: 'Add another time range' }).click();
  await page.getByLabel('Monday start').nth(1).fill('14:00');
  await page.getByLabel('Monday end').nth(1).fill('18:00');
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(page.getByText('Hours saved')).toBeVisible();

  // A full reload drops the in-memory access token; the refresh cookie restores the session.
  await page.reload();
  await expect(page.getByLabel('Monday start').nth(1)).toHaveValue('14:00');

  await openPage(page, 'Overview', /^Welcome, /);
  await expect(page.getByRole('img', { name: 'Done' })).toHaveCount(3);
});

test('overlapping hours are caught before they reach the server', async ({ page }) => {
  const id = Math.random().toString(36).slice(2, 8);
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Bilal');
  await page.getByLabel('Email').fill(`overlap-${id}@example.com`);
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Business name').fill(`Bilal Tutors ${id}`);
  await page.getByRole('button', { name: 'Create my booking page' }).click();
  await openPage(page, 'Hours & time off');

  await page.getByRole('button', { name: 'Add hours' }).first().click();
  await page.getByLabel('Monday start').fill('09:00');
  await page.getByLabel('Monday end').fill('13:00');
  await page.getByRole('button', { name: 'Add another time range' }).click();
  await page.getByLabel('Monday start').nth(1).fill('12:00');
  await page.getByLabel('Monday end').nth(1).fill('15:00');
  await page.getByRole('button', { name: 'Save hours' }).click();

  await expect(page.getByText('Overlaps 09:00–13:00')).toBeVisible();
});

test('staff see a read-only catalogue and no settings', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('hamza@bookeasy.app');
  await page.getByLabel('Password').fill('demo-password');
  await page.getByRole('button', { name: 'Log in' }).click();

  await expect(page.getByText("You're on the team at Glow Salon & Spa.")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);

  await openPage(page, 'Services');
  await expect(page.getByRole('cell', { name: 'Haircut' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add service' })).toHaveCount(0);
});

test('staff can neither pick nor add a business', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('hamza@bookeasy.app');
  await page.getByLabel('Password').fill('demo-password');
  await page.getByRole('button', { name: 'Log in' }).click();

  await expect(page.getByText("You're on the team at Glow Salon & Spa.")).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Business' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Add a business' })).toHaveCount(0);

  // Typing the address sends them back to the overview.
  await page.goto('/dashboard/businesses/new');
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Add a business' })).toHaveCount(0);
});
