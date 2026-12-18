import { expect, test } from '@playwright/test';

test('a customer finds a business on the home page and opens its booking page', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Book an appointment' }).first().click();
  const list = page.getByRole('list', { name: 'Businesses' });
  await expect(list.getByRole('link', { name: /Glow Salon & Spa/ })).toBeVisible();
  await expect(list.getByRole('link', { name: /Fade & Co Barbers/ })).toBeVisible();

  // Search covers services too: only the salon offers facials.
  await page.getByRole('searchbox', { name: 'Search businesses' }).fill('facial');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\?q=facial/);
  await expect(list.getByRole('link')).toHaveCount(1);

  await list.getByRole('link', { name: /Glow Salon & Spa/ }).click();
  await expect(page).toHaveURL(/\/b\/glow-salon$/);
  await expect(page.getByRole('heading', { name: 'Glow Salon & Spa' })).toBeVisible();
});

test('a search with no match says so', async ({ page }) => {
  await page.goto('/?q=zzz-no-such-business#book');
  await expect(page.getByText('Nothing matches “zzz-no-such-business”.')).toBeVisible();
});
