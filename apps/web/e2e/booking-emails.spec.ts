import { expect, type Page, test } from '@playwright/test';

/** Mailpit, the local test inbox (docker compose locally, a service container in CI). */
const MAILPIT = 'http://localhost:8025/api/v1';

interface MailpitMessage {
  ID: string;
  Subject: string;
}

/** Waits for an email to `to` whose subject matches, and returns its plain text. */
async function emailTo(page: Page, to: string, subject: RegExp): Promise<string> {
  let found: MailpitMessage | undefined;
  await expect(async () => {
    const res = await page.request.get(`${MAILPIT}/search`, { params: { query: `to:"${to}"` } });
    const { messages } = (await res.json()) as { messages: MailpitMessage[] };
    found = messages.find((m) => subject.test(m.Subject));
    expect(found, `an email to ${to} matching ${subject}`).toBeDefined();
  }).toPass({ timeout: 15_000 });
  const res = await page.request.get(`${MAILPIT}/message/${found!.ID}`);
  return ((await res.json()) as { Text: string }).Text;
}

test('the customer is emailed, cancels from the link, and both sides hear about it', async ({
  page,
}, testInfo) => {
  // Desktop and mobile run in parallel: each books its own barber so they never race.
  const barber = testInfo.project.name === 'mobile' ? 'Usman' : 'Bilal';
  const email = `sara-${testInfo.project.name}-${Date.now()}@example.com`;

  await page.goto('/b/fade-barbers');
  await page.getByRole('button', { name: 'Haircut' }).click();
  await page.getByRole('group', { name: 'Staff' }).getByRole('button', { name: barber }).click();
  const days = page.getByRole('group', { name: 'Day' }).getByRole('button');
  const times = page.getByRole('group', { name: 'Time' });
  for (let i = 0; i < 7; i++) {
    await days.nth(i).click();
    await expect(times.or(page.getByText('No free times on this day'))).toBeVisible();
    if (await times.isVisible()) break;
  }
  await times.getByRole('button').first().click();
  await page.getByLabel('Your name').fill('Sara Khan');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('radio', { name: /^Card at the business/ }).check();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByText(`We've emailed the details to ${email}`)).toBeVisible();

  // The confirmation email carries the manage link.
  const confirmation = await emailTo(page, email, /^Booking confirmed: Haircut/);
  const link = /http:\/\/localhost:3000\/booking\/[\w-]+/.exec(confirmation)![0];

  await page.goto(link);
  await expect(
    page.getByRole('heading', { name: 'Your booking at Fade & Co Barbers' }),
  ).toBeVisible();
  await expect(page.getByText('Confirmed')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page.getByText('This booking is cancelled.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel booking' })).toHaveCount(0);

  await emailTo(page, email, /^You cancelled your booking/);
  // The business email (the demo owner's) hears that this customer cancelled.
  await emailTo(page, 'demo@bookeasy.app', /^Cancelled by customer: Sara Khan/);
});

test('a link that was never issued explains itself', async ({ page }) => {
  await page.goto('/booking/this-is-not-a-real-booking-link-0123456789');
  await expect(page.getByRole('heading', { name: 'Booking not found' })).toBeVisible();
});
