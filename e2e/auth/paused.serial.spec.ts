import { expect, test, type Page } from '@playwright/test';
import { closePools } from '../../packages/core/src/db/pools.ts';
import { readSetting } from '../../packages/core/src/settings/read.ts';
import { seedSetting } from '../../packages/core/src/testing/seed-a.ts';
import { gotoHydrated } from '../support/route-marker.ts';
import { toFinish } from './sign-up-support.ts';
import { unique } from './support.ts';

// Sign-up while registration is off: /auth/sign-up says so up front, in place of the email form, with the
// ways on. It saves registration.enabled, which every sign-up spec reads, so it is a serial spec and puts the
// switch back after. Its emailed proof counts against a client address of its own (X-Forwarded-For).
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database to set registration.enabled (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

let saved: boolean | undefined;
test.beforeAll(async () => {
  saved = await readSetting('registration.enabled');
});
test.afterAll(async () => {
  if (saved !== undefined) await seedSetting('registration.enabled', saved);
  await closePools();
});

const main = (page: Page) => page.getByRole('main');

test.use({ extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.60' } });

test('registration off: the paused message and the ways on, no form, with scripts on and off; Finish is still refused', async ({
  page,
  browser,
}) => {
  // A sign-up already at Finish your account when the switch goes off.
  await seedSetting('registration.enabled', true);
  const late = await browser.newPage();
  await late.setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.60' });
  await toFinish(late, `${unique('paused')}@example.test`);
  await seedSetting('registration.enabled', false);
  await gotoHydrated(page, '/auth/sign-up?invite=PB-2222-2222');
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Create your account');
  await expect(main(page).getByRole('status')).toHaveText('Sign-up is paused for now. Try again later.');
  await expect(main(page).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/sign-in');
  await expect(main(page).getByRole('link', { name: 'Back to the feeds' })).toHaveAttribute('href', '/');
  await expect(main(page).locator('form')).toHaveCount(0);
  await expect(main(page).locator('input')).toHaveCount(0);

  // The server renders it: no script needed.
  const context = await browser.newContext({ javaScriptEnabled: false, locale: 'de-DE', extraHTTPHeaders: { 'Accept-Language': 'de-DE' } });
  const plain = await context.newPage();
  await plain.goto('/auth/sign-up');
  await expect(main(plain).getByRole('status')).toHaveText('Die Registrierung ist gerade pausiert. Versuch es später noch einmal.');
  await expect(main(plain).getByRole('link', { name: 'Zurück zu den Feeds' })).toBeVisible();
  await expect(main(plain).locator('input')).toHaveCount(0);
  await context.close();

  // A form opened before the switch went off is still refused when it is sent.
  await late.getByLabel('Invite code').fill('PB-2222-2222');
  await late.getByLabel('Username').fill(unique('paused'));
  await late.getByLabel('Day').fill('1');
  await late.getByLabel('Month').selectOption({ label: 'January' });
  await late.getByLabel('Year').fill('1990');
  const terms = late.getByRole('checkbox', { name: /^I agree to the Terms/ });
  await terms.focus();
  await late.keyboard.press('Space');
  await late.getByRole('button', { name: 'Create account' }).click();
  await expect(late.getByRole('alert').first()).toHaveText('Sign-up is paused for now.');
  await late.close();
});

test('registration on: the email form, as before', async ({ page }) => {
  await seedSetting('registration.enabled', true);
  await gotoHydrated(page, '/auth/sign-up');
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Create your account');
  await expect(main(page).getByRole('form', { name: 'Create your account' })).toBeVisible();
  await expect(main(page).getByRole('textbox', { name: 'Email' })).toBeVisible();
  await expect(main(page).getByText('Sign-up is paused for now.')).toHaveCount(0);
});
