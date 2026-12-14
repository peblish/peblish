import { expect, test } from '@playwright/test';
import { landed, seed, signIn, unique } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The Account tab. Account deletion refused for a wrong password, through the real page, with scripts on (the
// enhanced form keeps what was typed) and off (a plain post, answered 303 with ?error=). The
// account stays: the page still loads signed in and the person can still sign in elsewhere. And Appearance,
// at the tab's foot, which needs scripts.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');

type Person = { name: string; email: string; password: string };

for (const scripts of [true, false]) {
  test(`a deletion with the wrong password is refused and leaves the account, with scripts ${scripts ? 'on' : 'off'}`, async ({
    browser,
  }) => {
    const person = seed('e2e-person', unique(scripts ? 'keep_js' : 'keep_plain')) as Person;
    // An address of its own, so this wrong password spends no other spec's budget (the e2e server trusts X-Forwarded-For).
    const extraHTTPHeaders = { 'x-forwarded-for': scripts ? '192.0.2.71' : '192.0.2.72' };
    const context = await browser.newContext({ javaScriptEnabled: scripts, extraHTTPHeaders });
    const page = await context.newPage();
    const hydrated = () => (scripts ? page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' }) : Promise.resolve());
    await page.goto('/auth/sign-in');
    await hydrated();
    await signIn(page, person.email, person.password);
    await page.waitForURL('/');

    await page.goto('/settings/account');
    await hydrated();
    // Appearance needs scripts: without them the tab has no such section, heading and all.
    await expect(page.getByRole('radiogroup', { name: 'Appearance' })).toHaveCount(scripts ? 1 : 0);
    await expect(page.getByRole('heading', { name: 'Appearance' })).toHaveCount(scripts ? 1 : 0);
    const form = page.getByRole('form', { name: 'Delete account' });
    // A member with a password confirms with it; the emailed code is for members without one.
    await expect(form.getByLabel('Code from your email')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send a code' })).toHaveCount(0);
    await form.getByLabel('Type your username to confirm').fill(person.name);
    await form.getByLabel('Password', { exact: true }).fill('not the password');
    const posted = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/settings/account',
    );
    await form.getByRole('button', { name: 'Delete my account' }).click();
    const answer = await posted;
    expect(new URLSearchParams(answer.request().postData() ?? '').get('intent')).toBe('delete');
    if (scripts) {
      // The enhanced form stays on the page and keeps what was typed.
      expect(answer.status()).toBe(400);
      await expect(form.getByLabel('Type your username to confirm')).toHaveValue(person.name);
    } else {
      expect(answer.status()).toBe(303);
      await page.waitForURL('/settings/account?error=password.wrong');
    }
    await expect(form.getByRole('alert')).toHaveText('The password is wrong.');

    // Still there: the page loads signed in, and a new sign-in works.
    await page.goto('/settings/account');
    await expect(page.getByText(`@${person.name}@`)).toBeVisible();
    const elsewhere = await (await browser.newContext({ extraHTTPHeaders })).newPage();
    await elsewhere.goto('/auth/sign-in');
    await elsewhere.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await signIn(elsewhere, person.email, person.password);
    await elsewhere.waitForURL('/');
    await elsewhere.context().close();
    await context.close();
  });
}

test('Dark chosen under Appearance on the Account tab applies at once and survives a reload', async ({ page }) => {
  const person = seed('e2e-person', unique('scheme')) as Person;
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, person.email, person.password);
  await landed(page, '/');
  await gotoHydrated(page, '/settings/account');
  const appearance = page.getByRole('main').getByRole('radiogroup', { name: 'Appearance' });
  await expect(appearance.getByRole('radio', { name: 'System' })).toBeChecked();
  // The choice is stored by a server function's answer (shell/prefs-fn.ts): the reload waits for it.
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.startsWith('/_serverFn/'),
  );
  await appearance.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-muxui-color-scheme', 'dark');
  await saved;
  await page.reload();
  await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await expect(page.locator('html')).toHaveAttribute('data-muxui-color-scheme', 'dark');
  await expect(appearance.getByRole('radio', { name: 'Dark' })).toBeChecked();
});
