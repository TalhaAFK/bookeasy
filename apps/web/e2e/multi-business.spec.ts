import { expect, type Page, test } from '@playwright/test';

async function createBusiness(page: Page, name: string, submit: string) {
  await page.getByLabel('Business name').fill(name);
  await page.getByRole('button', { name: submit }).click();
}

test('one owner runs two businesses and switches between them', async ({ page }) => {
  const id = Math.random().toString(36).slice(2, 8);
  const first = `Ali Salon ${id}`;
  const second = `Ali Barbers ${id}`;

  await page.goto('/register');
  await page.getByLabel('Your name').fill('Ali Hassan');
  await page.getByLabel('Email').fill(`ali-${id}@example.com`);
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();

  await createBusiness(page, first, 'Create my booking page');
  await expect(page.getByRole('heading', { name: 'Welcome, Ali' })).toBeVisible();
  // With one business there is nothing to switch between.
  await expect(page.getByRole('combobox', { name: 'Business' })).toHaveCount(0);

  const nav = page.getByRole('navigation', { name: 'Dashboard' });
  await nav.getByRole('link', { name: 'Add a business' }).click();
  await expect(page.getByRole('heading', { name: 'Add a business' })).toBeVisible();
  await createBusiness(page, second, 'Create business');

  // The new business is selected, and it has its own (empty) catalogue.
  const switcher = page.getByRole('combobox', { name: 'Business' });
  await expect(switcher.locator('option:checked')).toHaveText(second);
  await expect(page.getByText(`/b/ali-barbers-${id}`)).toBeVisible();

  await switcher.selectOption({ label: first });
  await expect(page.getByText(`/b/ali-salon-${id}`)).toBeVisible();

  // The choice is remembered across a reload.
  await page.reload();
  await expect(
    page.getByRole('combobox', { name: 'Business' }).locator('option:checked'),
  ).toHaveText(first);
  await expect(page.getByText(`/b/ali-salon-${id}`)).toBeVisible();
});
