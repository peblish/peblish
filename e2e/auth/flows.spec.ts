import { expect, test, type Browser, type Page } from '@playwright/test';
import { gotoHydrated, recordConsole } from '../support/route-marker.ts';
import { toFinish } from './sign-up-support.ts';
import {
  base32,
  expectAccessible,
  freshTotp,
  landed,
  mailCount,
  mailedLink,
  seed,
  signIn,
  signOut,
  unique,
  type Admin,
} from './support.ts';

// Lane A end to end, on the built server and the lane database: the admin invites, a person
// signs up with the code (the address proven by an emailed code, then Finish your account),
// adds a password through the reset mail, turns on TOTP and signs in with a code and with a
// recovery code, revokes a session, resets the password and deletes the account; then a member
// whose address was never verified verifies it by the emailed link. The steps share one person,
// so they run in order. Its own client address (the web server trusts
// X-Forwarded-For in e2e), so its sign-ins and emailed proofs spend no other spec's budget.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });
test.use({ extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.10' } });

let admin: Admin;
test.beforeAll(() => {
  admin = seed('e2e-admin') as Admin;
});
const person = { name: unique('mira'), password: 'my first long passphrase', newPassword: 'a second long passphrase' };
const email = `${person.name}@example.test`;
let inviteCode = '';
let totpKey: Uint8Array = new Uint8Array();
let recoveryCodes: string[] = [];

async function freshPage(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

/**
 * The viewer's own links, by accessible name: the header's Inbox and, for a moderator or an admin, the
 * sidebar's Moderation queue (none for anyone else). A link's text also holds its count badge ("2 open"),
 * which the name leads with the label.
 */
async function expectViewerLinks(page: Page, inbox: string | RegExp, queue?: string | RegExp): Promise<void> {
  await expect(page.getByRole('banner').getByRole('link', { name: /^Inbox/ })).toHaveAccessibleName(inbox);
  const queueLink = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: /^Moderation queue/ });
  if (queue) await expect(queueLink).toHaveAccessibleName(queue);
  else await expect(queueLink).toHaveCount(0);
}

/** Ticks the terms box as a keyboard user does: Mux's checkbox keeps its native input visually hidden, at no size. */
async function checkTerms(page: Page): Promise<void> {
  const terms = page.getByRole('checkbox', { name: /^I agree to the Terms/ });
  await terms.focus();
  await page.keyboard.press('Space');
  await expect(terms).toBeChecked();
}

/** Finish your account's handle, date of birth and terms; the invite is already there. */
async function finishAccount(page: Page, name: string, [day, month, year]: [string, string, string]): Promise<void> {
  await page.getByLabel('Username').fill(name);
  await page.getByLabel('Day').fill(day);
  await page.getByLabel('Month').selectOption({ label: month });
  await page.getByLabel('Year').fill(year);
  await checkTerms(page);
  await page.getByRole('button', { name: 'Create account' }).click();
}

/** The two-factor step with one of the recovery codes (each works once). */
async function withRecoveryCode(page: Page, code: string | undefined): Promise<void> {
  await landed(page, /\/auth\/two-factor/);
  await page.getByRole('link', { name: 'Use a recovery code' }).click();
  await landed(page, /recovery=yes/);
  await page.getByRole('textbox', { name: 'Recovery code' }).fill(code ?? '');
  await page.getByRole('button', { name: 'Verify' }).click();
  await landed(page, '/');
}

test('the admin signs in with a TOTP code and creates an invite', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${admin.name}`, admin.password);
  await landed(page, /\/auth\/two-factor/);
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(admin.totpSecret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await landed(page, '/');

  // Signed in, the admin and settings pages are personal: never cached.
  for (const path of ['/admin/registration', '/settings/security', '/settings/account']) {
    const response = await page.goto(path);
    expect([path, response?.status(), response?.headers()['cache-control']]).toEqual([path, 200, 'private, no-store']);
  }
  await gotoHydrated(page, '/admin/registration');
  // An admin sees every admin tab, the inbox and the queue, and the Admin entry in the account menu.
  const tabs = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(tabs.getByRole('link')).toHaveText([
    'Settings',
    'Pages',
    'Reports',
    'Bans',
    'Peers',
    'Media',
    'Registration and invites',
    'Sign-in',
    'Custom code',
    'Admins',
  ]);
  await expect(tabs.getByRole('link', { name: 'Registration and invites' })).toHaveAttribute('aria-current', 'page');
  // Each link may carry a count: the lane database keeps notices and open reports from other specs.
  await expectViewerLinks(page, /^Inbox(\s+\d+\+?\s+unread)?$/, /^Moderation queue(\s+\d+\+?\s+open)?$/);
  // The account menu is a Mux Menu: its entries exist only while it is open, as menu items.
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Account:/ })
    .click();
  const adminItem = page.getByRole('menu', { name: 'Account' }).getByRole('menuitem', { name: 'Admin' });
  await expect(adminItem).toBeVisible();
  await adminItem.click();
  await landed(page, '/admin/settings');
  await gotoHydrated(page, '/admin/registration');
  await page.getByRole('textbox', { name: 'Label' }).fill(`e2e ${person.name}`);
  await page.getByLabel('Max uses').fill('2');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('invite-code')).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  inviteCode = (await page.getByTestId('invite-code').textContent()) ?? '';
  expect(inviteCode).toMatch(/^PB-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  const row = page
    .getByRole('list', { name: 'Invites' })
    .getByRole('listitem')
    .filter({ hasText: `e2e ${person.name}` });
  await expect(row).toContainText('0 / 2');
  await expect(row).toContainText('Active');
  await expectAccessible(page);
  // Shown once: a reload, or a URL naming the code, shows no code.
  await gotoHydrated(page, '/admin/registration');
  await expect(page.getByTestId('invite-code')).toHaveCount(0);
  await gotoHydrated(page, `/admin/registration?created=${inviteCode}`);
  await expect(page.getByTestId('invite-code')).toHaveCount(0);
});

test('the invite link leads to sign-up by code; a password comes through the reset mail', async ({ page, baseURL }) => {
  await gotoHydrated(page, `/invite/${inviteCode}`);
  await expect(page.getByRole('heading', { name: /You're invited to/ })).toBeVisible();
  await expect(page.getByText(`@${admin.name}@`)).toBeVisible();
  await page.getByRole('button', { name: 'Continue to sign up' }).click();
  await landed(page, /\/auth\/sign-up\?invite=/);
  // The invite rides along to Finish your account, where it is shown and checked.
  await toFinish(page, email, { invite: inviteCode });
  await expect(page.getByLabel('Invite code')).toHaveValue(inviteCode);
  await expect(page.getByText(/Valid\. Invited by/)).toBeVisible();
  await finishAccount(page, person.name, ['14', 'March', '1994']);
  await landed(page, '/');
  await signOut(page);

  // The account has no password: the reset mail adds one.
  const mails = await mailCount(email);
  await gotoHydrated(page, '/auth/reset');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send the link' }).click();
  await landed(page, /sent=yes/);
  await page.goto(await mailedLink(email, baseURL!, mails));
  await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await page.getByLabel('New password', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Change password' }).click();
  await landed(page, /\/auth\/password\?reset=done/);
});

test('TOTP turns on with a code and shows the recovery codes once', async ({ page }) => {
  const log = recordConsole(page);
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, person.name, person.password);
  await landed(page, '/');
  // A member who moderates nothing: the Inbox and no Moderation queue; no admin tabs on an admin page.
  await expectViewerLinks(page, 'Inbox');
  await gotoHydrated(page, '/admin/registration');
  await expect(page.getByRole('navigation', { name: 'Admin sections' })).toHaveCount(0);
  await gotoHydrated(page, '/settings/security');
  await page.getByLabel('Confirm your password to start').fill(person.password);
  await page.getByRole('button', { name: 'Turn on' }).click();
  await landed(page, '/settings/security');
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  await expectAccessible(page);
  totpKey = base32((await page.getByTestId('totp-key').textContent()) ?? '');
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(totpKey));
  await page.getByRole('button', { name: 'Verify and turn on' }).click();
  await landed(page, '/settings/security');
  await expect(page.getByText('On.')).toBeVisible();
  recoveryCodes = await page.getByTestId('recovery-codes').locator('li').allTextContents();
  expect(recoveryCodes).toHaveLength(10);
  await page.reload();
  await expect(page.getByTestId('recovery-codes')).toHaveCount(0);
  expect(log.hydrationProblems()).toEqual([]);
  await signOut(page);
});

test('signing in asks for the code, or once for a recovery code', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, email, person.password);
  await landed(page, /\/auth\/two-factor/);
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill('000000');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('alert')).toHaveText('That code is wrong. Try the newest one.');
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(totpKey));
  await page.getByRole('button', { name: 'Verify' }).click();
  await landed(page, '/');
  await signOut(page);

  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, email, person.password);
  await withRecoveryCode(page, recoveryCodes[0]);
  await gotoHydrated(page, '/settings/security');
  await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible();
});

test('a session signed in elsewhere can be revoked', async ({ page, browser }) => {
  const other = await freshPage(browser);
  await gotoHydrated(other, '/auth/sign-in');
  await signIn(other, email, person.password);
  await withRecoveryCode(other, recoveryCodes[1]);

  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, email, person.password);
  await withRecoveryCode(page, recoveryCodes[2]);
  await gotoHydrated(page, '/settings/security');
  const sessions = page.getByTestId('session');
  const before = await sessions.count();
  expect(before).toBeGreaterThanOrEqual(2);
  await expect(sessions.filter({ hasText: 'THIS DEVICE' })).toHaveCount(1);
  await sessions.filter({ hasNotText: 'THIS DEVICE' }).first().getByRole('button', { name: 'Revoke' }).click();
  await landed(page, '/settings/security');
  await expect(sessions).toHaveCount(before - 1);
  await page.getByRole('button', { name: 'Sign out all other sessions' }).click();
  await landed(page, '/settings/security');
  await expect(sessions).toHaveCount(1);

  await other.goto('/settings/security');
  await landed(other, /\/auth\/sign-in\?redirect=/);
  await signOut(page);
});

test('a password reset by mail replaces the password', async ({ page, baseURL }) => {
  const mails = await mailCount(email);
  await gotoHydrated(page, '/auth/reset');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send the link' }).click();
  await landed(page, /sent=yes/);
  await page.goto(await mailedLink(email, baseURL!, mails));
  await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await page.getByLabel('New password', { exact: true }).fill(person.newPassword);
  await page.getByRole('button', { name: 'Change password' }).click();
  await landed(page, /\/auth\/password\?reset=done/);
  await signIn(page, email, person.password);
  await expect(page.getByRole('alert')).toHaveText('Email or password is wrong.');
  await signIn(page, email, person.newPassword);
  await landed(page, /\/auth\/two-factor/);
});

test('deleting the account signs out, blocks sign-in, and leaves the ledger row and event', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, email, person.newPassword);
  await withRecoveryCode(page, recoveryCodes[3]);
  await gotoHydrated(page, '/settings/account');
  await page.getByLabel('Type your username to confirm').fill(person.name);
  await page.getByLabel('Password', { exact: true }).fill(person.newPassword);
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.waitForURL('/');
  await gotoHydrated(page, '/settings/account');
  await landed(page, /\/auth\/sign-in/);
  await signIn(page, email, person.newPassword);
  await expect(page.getByRole('alert')).toHaveText('Email or password is wrong.');
  expect(seed('deleted', person.name)).toEqual({ deleted: true, login: false, ledgerRows: 1, deletedEvents: 1 });
});

test('an under-16 date of birth blocks sign-up from this browser for 24 hours', async ({ page, context }) => {
  await toFinish(page, `${unique('kid')}@example.test`, { invite: inviteCode });
  const year = new Date().getUTCFullYear() - 12;
  await finishAccount(page, unique('kid'), ['1', 'January', String(year)]);
  await landed(page, '/auth/finish');
  await expect(page.getByRole('heading', { name: "You can't create an account" })).toBeVisible();
  const gate = (await context.cookies()).find(({ name }) => name === 'peblish.age_gate');
  expect(gate?.httpOnly).toBe(true);
  expect((gate?.expires ?? 0) - Date.now() / 1000).toBeGreaterThan(24 * 3600 - 60);
  // A retry, even with a new invite link, still meets the block.
  await gotoHydrated(page, `/auth/sign-up?invite=${inviteCode}`);
  await expect(page.getByRole('heading', { name: "You can't create an account" })).toBeVisible();
  // The invite was not used by the blocked attempt (one use left of two).
  await gotoHydrated(page, `/invite/${inviteCode}`);
  await expect(page.getByText(/1 use left/)).toBeVisible();
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('sign-up through the invite by plain form posts', async ({ page }) => {
    // The invite's second and last use (the first was the person above; the under-16 attempt used none).
    const name = unique('nojs');
    await page.goto(`/invite/${inviteCode}`);
    await page.getByRole('button', { name: 'Continue to sign up' }).click();
    await page.waitForURL(/\/auth\/sign-up\?invite=/);
    await toFinish(page, `${name}@example.test`, { invite: inviteCode, scripts: false });
    await expect(page.getByLabel('Invite code')).toHaveValue(inviteCode);
    await finishAccount(page, name, ['2', 'June', '1990']);
    await page.waitForURL('/');
    await expect(page.getByRole('banner').getByRole('link', { name: `Account: ${name}` })).toBeVisible();
  });

  test('a password reset request by plain form post', async ({ page }) => {
    await page.goto('/auth/reset');
    await page.getByLabel('Email').fill(`${unique('nobody')}@example.test`);
    await page.getByRole('button', { name: 'Send the link' }).click();
    await page.waitForURL('/auth/reset?sent=yes');
    await expect(page.getByText(/If an account uses that address/)).toBeVisible();
  });

  test('sign-in still works by plain form posts, errors included', async ({ page }) => {
    await page.goto('/auth/sign-in');
    await signIn(page, 'nobody@example.test', 'not the password');
    await page.waitForURL(/error=credentials\.invalid/);
    await expect(page.getByRole('alert')).toHaveText('Email or password is wrong.');
    await signIn(page, `@${admin.name}`, admin.password);
    await page.waitForURL(/\/auth\/two-factor/);
    await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(admin.totpSecret));
    await page.getByRole('button', { name: 'Verify' }).click();
    await page.waitForURL('/');
  });
});

test.describe('an unverified member', () => {
  // Members who signed up with a password before email sign-in still verify by the emailed link (/auth/verify).
  type Unverified = { name: string; email: string; password: string };

  test('signs in with the password from the sign-in page, asks for a new link, and the link works once', async ({ page, baseURL }) => {
    const member = seed('e2e-unverified', unique('unver')) as Unverified;
    await gotoHydrated(page, '/auth/sign-in');
    // The password is a link on the sign-in page, so it never waits on an emailed code.
    await page.getByRole('link', { name: 'Use your password' }).click();
    await landed(page, '/auth/password');
    await signIn(page, member.email, member.password);
    await landed(page, '/');
    await gotoHydrated(page, '/auth/verify');
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await expect(page.getByText('Pending')).toBeVisible();
    await page.getByRole('button', { name: 'Send the link again' }).click();
    await landed(page, '/auth/verify?sent=yes');
    await expect(page.getByRole('status')).toHaveText('We sent a new link.');
    await page.goto(await mailedLink(member.email, baseURL!));
    await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Link already used' })).toBeVisible();
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('asks for a new link by a plain form post', async ({ page }) => {
      const member = seed('e2e-unverified', unique('unver')) as Unverified;
      await page.goto('/auth/sign-in');
      await signIn(page, member.email, member.password);
      await page.waitForURL('/');
      await page.goto('/auth/verify');
      await page.getByRole('button', { name: 'Send the link again' }).click();
      await page.waitForURL('/auth/verify?sent=yes');
      await expect(page.getByRole('status')).toHaveText('We sent a new link.');
      await expect.poll(() => mailCount(member.email)).toBe(1);
    });
  });
});
