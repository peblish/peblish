import { expect, test, type Browser, type Page } from '@playwright/test';
import { landed, mailCount, mailedCode, seed, signInByCode, unique } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// Members without a password (signed up with Google or an emailed code) on the settings pages:
// wherever others type their password they ask for a code by email (Send a code) and type it.
// Adding a password, deleting the account and turning two-factor on, through the real pages;
// and a Google-linked member unlinking Google. Codes come from Mailpit (shared: e1_ names). Each
// test has a client address of its own (X-Forwarded-For, which the e2e server trusts), so its
// sign-in and action codes spend no other spec's budget.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');

type Member = { name: string; email: string };

/** A context of its own at `ip`, signed in as `member` with an emailed code, on `path`, hydrated. */
async function signedInAt(browser: Browser, member: Member, ip: string, path: string): Promise<Page> {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': ip } });
  const page = await context.newPage();
  await gotoHydrated(page, '/auth/sign-in');
  await signInByCode(page, member.email);
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
  await gotoHydrated(page, path);
  return page;
}

/** Presses the form's Send a code and answers with the code that mail brought. */
async function sendCode(page: Page, form: string, member: Member, sent: string): Promise<string> {
  const before = await mailCount(member.email);
  await page.getByRole('form', { name: form }).getByRole('button', { name: 'Send a code' }).click();
  await landed(page, new RegExp(`[?&]sent=${sent}`));
  await expect(page.getByRole('form', { name: form }).getByText(`Sent to ${member.email}. It works for 10 minutes.`)).toBeVisible();
  return mailedCode(member.email, before);
}

test('a member without a password adds one with an emailed code', async ({ browser }) => {
  const member = seed('e2e-passwordless', unique('e1_addpw')) as Member;
  const page = await signedInAt(browser, member, '192.0.2.81', '/settings/security');
  const methods = page.getByRole('region', { name: 'Sign-in methods' });
  await expect(methods.getByTestId('method-password')).toContainText('Not set');
  await expect(methods.getByRole('link', { name: 'Add', exact: true })).toHaveAttribute('href', '#sec-password');
  const form = page.getByRole('form', { name: 'Add a password' });
  await expect(form.getByText(`We send it to ${member.email}.`)).toBeVisible();

  const code = await sendCode(page, 'Add a password', member, 'add-password');
  await form.getByLabel('New password', { exact: true }).fill('a long new passphrase');
  await form.getByLabel('Code from your email').fill(code);
  await form.getByRole('button', { name: 'Add password' }).click();
  await landed(page, /\?saved=password-added$/);
  await expect(page.getByText('Password added.')).toBeVisible();
  await expect(methods.getByTestId('method-password')).toContainText('Set');
  await expect(page.getByRole('region', { name: 'Password' }).getByRole('button', { name: 'Change password' })).toBeVisible();
  // Two-factor now asks for the password, as for any member with one.
  await expect(page.getByRole('form', { name: 'Turn on' }).getByLabel('Confirm your password to start')).toBeVisible();
  await page.context().close();
});

test('a member without a password deletes the account with an emailed code', async ({ browser }) => {
  const member = seed('e2e-passwordless', unique('e1_delcode')) as Member;
  const page = await signedInAt(browser, member, '192.0.2.82', '/settings/account');
  const form = page.getByRole('form', { name: 'Delete account' });
  await expect(form.getByLabel('Password', { exact: true })).toHaveCount(0);
  const code = await sendCode(page, 'Delete account', member, 'delete');

  // A wrong code deletes nothing.
  await form.getByLabel('Type your username to confirm').fill(member.name);
  await form.getByLabel('Code from your email').fill(code === '000000' ? '111111' : '000000');
  await form.getByRole('button', { name: 'Delete my account' }).click();
  await expect(form.getByRole('alert')).toHaveText('That code is wrong. Use the newest one, or send a new code.');
  expect(seed('deleted', member.name)).toMatchObject({ deleted: false, login: true });

  await form.getByLabel('Code from your email').fill(code);
  await form.getByRole('button', { name: 'Delete my account' }).click();
  await page.waitForURL('/');
  expect(seed('deleted', member.name)).toMatchObject({ deleted: true, login: false });
  await page.context().close();
});

test('a member without a password turns two-factor on with an emailed code', async ({ browser }) => {
  const member = seed('e2e-passwordless', unique('e1_2fa')) as Member;
  const page = await signedInAt(browser, member, '192.0.2.83', '/settings/security');
  const start = page.getByRole('form', { name: 'Turn on' });
  await expect(start.getByLabel('Confirm your password to start')).toHaveCount(0);
  const code = await sendCode(page, 'Turn on', member, 'two-factor-on');
  await start.getByLabel('Code from your email').fill(code);
  await start.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByTestId('totp-key')).toBeVisible();
  await page.context().close();
});

test('a member who signed up with Google sees it linked, and unlinks it', async ({ browser }) => {
  const member = seed('e2e-google', unique('e1_google')) as Member;
  const page = await signedInAt(browser, member, '192.0.2.84', '/settings/security');
  const methods = page.getByRole('region', { name: 'Sign-in methods' });
  await expect(methods.getByTestId('method-google')).toContainText(`Linked as ${member.email}`);
  await expect(page.getByRole('region', { name: 'Add a password' })).toContainText(
    'Optional. You can sign in with Google or your email without one.',
  );
  await methods.getByRole('button', { name: 'Unlink' }).click();
  await landed(page, /\?saved=google-unlinked$/);
  await expect(methods.getByText('Google unlinked. You can still sign in with your email.')).toBeVisible();
  // The e2e server has no Google client, so with nothing linked the row goes.
  await expect(methods.getByTestId('method-google')).toHaveCount(0);
  await page.context().close();
});
