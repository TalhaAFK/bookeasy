import { expect, type Page, test } from '@playwright/test';

async function logInAsDemoOwner(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill('demo@bookeasy.app');
  await page.getByLabel('Password').fill('demo-password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Ayesha' })).toBeVisible();
}

async function openPage(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Dashboard' }).getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}

/**
 * One test, so each browser project logs in once: login is rate limited per IP, and the
 * projects run in parallel from the same machine.
 */
test('the owner adds a walk-in booking, cancels it, and checks the stats', async ({
  page,
}, testInfo) => {
  // Desktop and mobile run in parallel on the same seeded salon, and the public booking test
  // books Hamza and Zara on the first free day: use other people and later days.
  const [staff, service] =
    testInfo.project.name === 'mobile' ? ['Hamza', 'Beard trim'] : ['Ayesha', 'Blow dry'];
  const customer = `Walk-in ${testInfo.project.name} ${Date.now().toString(36)}`;
  // Customers are recognised by phone number, so each run needs its own.
  const phone = `0300 ${String(Date.now()).slice(-7)}`;

  await logInAsDemoOwner(page);

  await test.step('add a booking taken by phone', async () => {
    await openPage(page, 'Bookings');
    await page.getByRole('button', { name: 'New booking' }).click();

    const dialog = page.getByRole('dialog', { name: 'New booking' });
    const serviceSelect = dialog.getByLabel('Service');
    const option = await serviceSelect.locator('option', { hasText: service }).textContent();
    await serviceSelect.selectOption({ label: option! });
    await dialog.getByLabel('Staff').selectOption({ label: staff });

    // From three days ahead, the first day with free times (the salon is closed on Sundays).
    const days = dialog.getByRole('group', { name: 'Day' }).getByRole('button');
    const times = dialog.getByRole('group', { name: 'Time' });
    for (let i = 3; ; i++) {
      await days.nth(i).click();
      await expect(times.or(dialog.getByText('No free times on this day'))).toBeVisible();
      if (await times.isVisible()) break;
    }
    await times.getByRole('button').last().click();

    await dialog.getByLabel('Customer name').fill(customer);
    await dialog.getByLabel('Phone').fill(phone);
    await dialog.getByRole('button', { name: 'Add booking' }).click();
    await expect(page.getByText('Booking added')).toBeVisible();
  });

  // Scoped to the page: toasts are list items too.
  const card = page.getByRole('main').getByRole('listitem').filter({ hasText: customer });
  await test.step('find it in the upcoming list, confirmed', async () => {
    await page
      .getByRole('group', { name: 'Show' })
      .getByRole('button', { name: 'Upcoming' })
      .click();
    await expect(card).toContainText('Confirmed');
    await expect(card).toContainText(phone);
    await expect(card).toContainText('Added by staff');
  });

  await test.step('cancel it', async () => {
    await card.getByRole('button', { name: `Cancel booking: ${customer}` }).click();
    await page
      .getByRole('dialog', { name: 'Cancel this booking?' })
      .getByRole('button', { name: 'Cancel booking' })
      .click();
    await expect(card).toContainText('Cancelled');
    await expect(card.getByRole('button', { name: /Reschedule/ })).toHaveCount(0);
  });

  await test.step('see weekly stats', async () => {
    await openPage(page, 'Stats');
    await expect(page.getByText('No-show rate', { exact: true })).toBeVisible();
    const weeks = page.getByRole('list', { name: 'Bookings per week' }).getByRole('listitem');
    await expect(weeks).toHaveCount(8);
    // Each column announces its week and value, e.g. "Week of 23 Nov: 41 bookings".
    await expect(weeks.last()).toHaveAccessibleName(/^Week of .+ \(this week\): \d+ bookings?$/);
  });
});
