import { expect, type Page, test } from '@playwright/test';

/**
 * Picks the first day in the strip that has free times and returns its time buttons.
 * Days are tried in order because the seeded salon is closed on Sundays and today's times may
 * already be past.
 */
async function firstDayWithTimes(page: Page) {
  const days = page.getByRole('group', { name: 'Day' }).getByRole('button');
  const times = page.getByRole('group', { name: 'Time' });
  for (let i = 0; i < 7; i++) {
    await days.nth(i).click();
    await expect(times.or(page.getByText('No free times on this day'))).toBeVisible();
    if (await times.isVisible()) return times.getByRole('button');
  }
  throw new Error('No free times in the first week');
}

test('a customer books a haircut and the time is no longer offered', async ({ page }, testInfo) => {
  // Desktop and mobile run in parallel on the same seeded salon: give each its own stylist so
  // they never race for the same slot.
  const stylist = testInfo.project.name === 'mobile' ? 'Zara' : 'Hamza';

  await page.goto('/b/glow-salon');
  await expect(page.getByRole('heading', { name: 'Glow Salon & Spa' })).toBeVisible();

  await page.getByRole('button', { name: 'Haircut' }).click();
  await page.getByRole('group', { name: 'Staff' }).getByRole('button', { name: stylist }).click();

  const times = await firstDayWithTimes(page);
  const slot = times.first();
  const time = (await slot.textContent())!.trim();
  await slot.click();

  await page.getByLabel('Your name').fill('Bilal Ahmed');
  await page.getByLabel('Email').fill(`bilal-${Date.now()}@example.com`);
  await page.getByLabel('Phone (optional)').fill('+92 300 7654321');
  // The customer must say how they'll pay.
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByText('Choose how you’ll pay')).toBeVisible();
  await page.getByRole('radio', { name: /^Cash/ }).check();
  await page.getByRole('button', { name: 'Confirm booking' }).click();

  await expect(page.getByRole('heading', { name: "You're booked!" })).toBeVisible();
  await expect(page.getByText('Cash at the business')).toBeVisible();
  await expect(page.getByText(stylist, { exact: true })).toBeVisible();
  await expect(page.getByText(new RegExp(`at ${time}$`))).toBeVisible();

  // Book again with the same stylist on the same day: that time is gone.
  await page.getByRole('button', { name: 'Book another appointment' }).click();
  await page.getByRole('group', { name: 'Staff' }).getByRole('button', { name: stylist }).click();
  const timesAfter = page.getByRole('group', { name: 'Time' });
  await expect(timesAfter.or(page.getByText('No free times on this day'))).toBeVisible();
  await expect(timesAfter.getByRole('button', { name: time, exact: true })).toHaveCount(0);
});

test('an unknown booking page explains itself', async ({ page }) => {
  await page.goto('/b/no-such-salon');
  await expect(page.getByRole('heading', { name: 'Booking page not found' })).toBeVisible();
});
