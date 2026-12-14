import { expect, test, type Page } from '@playwright/test';
import { closePools } from '../../packages/core/src/db/pools.ts';
import { seedAccount, seedInvite, seedPasswordless, seedTwoFactor, seedUnverified } from '../../packages/core/src/testing/seed-a.ts';
import { cookieHeader } from '../support/cookies.ts';
import { gotoHydrated } from '../support/route-marker.ts';
import { expectAccessible, freshTotp, landed, mailCount, mailedCode, mailedLink, seed, unique } from './support.ts';
import { checkSubmit, toFinish } from './sign-up-support.ts';

// Signing in and up with an emailed code or link (B, email first), on the built server and the lane database:
// a password member and a passwordless one by code, a wrong code, the link's confirm page, sign-up by code to
// Finish your account, the password step, two-factor after a code, an unknown handle, an unverified account's
// notice, the code without JavaScript, and no Google button while Google is not configured. Every proof asked for
// here counts against one client address, its own (the web server trusts X-Forwarded-For in e2e), so the other
// specs' budget is untouched; every address is new, so no address's own budget runs out.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seeds (DATABASE_URL)');
test.use({ extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.20' } });
// The e2e admin's seed also lifts the account cap, so the sign-up here is not refused on a lane database that
// many runs have filled.
test.beforeAll(() => {
  seed('e2e-admin');
});
test.afterAll(() => closePools());

const person = (prefix: string) => seedAccount(unique(prefix));

/** The sign-in page, what is typed, Continue: Check your email. */
async function askForCode(page: Page, typed: string, path = '/auth/sign-in'): Promise<void> {
  await gotoHydrated(page, path);
  await page.getByLabel('Email or handle').fill(typed);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await landed(page, /\/auth\/check/);
}

async function enterCode(page: Page, code: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(code);
  await checkSubmit(page).click();
}

test('a password member signs in with an emailed code and lands where they started', async ({ page }) => {
  const { email } = await person('code');
  const mails = await mailCount(email);
  await askForCode(page, email, '/auth/sign-in?redirect=%2Fsettings%2Faccount');
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText(`We sent an email to ${email}. Enter the code from it, or open its link.`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Use your password instead' })).toHaveAttribute(
    'href',
    '/auth/password?redirect=%2Fsettings%2Faccount&via=check',
  );
  await expectAccessible(page);
  await enterCode(page, await mailedCode(email, mails));
  await landed(page, '/settings/account');
});

test('a passwordless member signs in with a code; a wrong code is refused under the field first', async ({ page }) => {
  const { email, name } = await seedPasswordless(unique('nopass'));
  const mails = await mailCount(email);
  await askForCode(page, `@${name}`);
  await expect(page.getByText(`We sent an email to @${name}.`, { exact: false })).toBeVisible();
  const code = await mailedCode(email, mails);
  await enterCode(page, code === '000000' ? '111111' : '000000');
  await expect(page.getByRole('alert').first()).toHaveText('That code is wrong. Use the newest one, or send a new code.');
  await expect(page.getByRole('textbox', { name: 'Code', exact: true })).toHaveAttribute('aria-invalid', 'true');
  await enterCode(page, code);
  await landed(page, '/');
  await expect(page.getByRole('banner').getByRole('button', { name: `Account: ${name}` })).toBeVisible();
});

test('a handle that matches no one gets the same page as one that does, and no mail', async ({ page }) => {
  const known = await person('known');
  const nobody = unique('nobody');
  const main = page.getByRole('main');
  await askForCode(page, `@${known.name}`);
  const knownText = (await main.innerText()).replaceAll(known.name, 'NAME');
  await askForCode(page, `@${nobody}`);
  expect((await main.innerText()).replaceAll(nobody, 'NAME')).toBe(knownText);
  // Its code is never right, as no mail carries one.
  await enterCode(page, '123456');
  await expect(page.getByRole('alert').first()).toHaveText('That code is wrong. Use the newest one, or send a new code.');
  expect(await mailCount(`${nobody}@example.test`)).toBe(0);
});

test('the emailed link asks before it signs in, and works once', async ({ page, baseURL }) => {
  const { email, name } = await person('link');
  const mails = await mailCount(email);
  await askForCode(page, email);
  const link = await mailedLink(email, baseURL!, mails);
  expect(new URL(link).pathname).toBe('/auth/email');
  // Opening the link (as a mail scanner does) signs no one in.
  await gotoHydrated(page, link);
  await expect(page.getByRole('heading', { name: /^Continue to / })).toBeVisible();
  await expectAccessible(page);
  // The browser's cookies, the Secure session's among them were there one (cookieHeader): sent to sign in.
  const settings = async () =>
    (await page.request.get('/settings/account', { headers: { cookie: await cookieHeader(page.context()) }, maxRedirects: 0 })).status();
  expect(await settings()).toBe(307);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await landed(page, '/');
  await expect(page.getByRole('banner').getByRole('button', { name: `Account: ${name}` })).toBeVisible();
  // The same request once Continue has signed in: the page, so the check above could see a session.
  expect(await settings()).toBe(200);
  // Spent: the same link again says so.
  await gotoHydrated(page, link);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This link has expired or was used. Ask for a new one.');
});

test('sign-up by code goes through Finish your account and ends signed in with the new handle', async ({ page }) => {
  const referrer = await person('ref');
  const { code: invite } = await seedInvite(referrer.actorId, { maxUses: 1, label: `e2e ${referrer.name}` });
  const name = unique('fresh');
  const email = `${name}@example.test`;
  await toFinish(page, email, { invite });
  await expect(page.getByRole('heading', { name: 'Finish your account' })).toBeVisible();
  await expect(page.getByText(`Email confirmed: ${email}.`)).toBeVisible();
  await expect(page.getByLabel('Invite code')).toHaveValue(invite);
  await expect(page.getByText(`Valid. Invited by @${referrer.name}@`, { exact: false })).toBeVisible();
  await page.getByLabel('Username').fill(name);
  // The handle it makes, as it is typed.
  await expect(page.getByText(new RegExp(`^@${name}@`))).toBeVisible();
  await page.getByLabel('Day').fill('14');
  await page.getByLabel('Month').selectOption({ label: 'March' });
  await page.getByLabel('Year').fill('1994');
  const terms = page.getByRole('checkbox', { name: /^I agree to the Terms/ });
  await terms.focus();
  await page.keyboard.press('Space');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Create account' }).click();
  await landed(page, '/');
  await expect(page.getByRole('banner').getByRole('button', { name: `Account: ${name}` })).toBeVisible();
});

test('the password step shows what was typed, with a way to change it', async ({ page }) => {
  const { email, password } = await person('pw');
  await askForCode(page, email);
  await page.getByRole('link', { name: 'Use your password instead' }).click();
  await landed(page, '/auth/password?via=check');
  await expect(page.getByRole('main').getByText(email, { exact: true })).toBeVisible();
  // Posted as a text field a password manager pairs with the password, out of sight.
  await expect(page.locator('input[autocomplete="username"]')).toHaveValue(email);
  await expect(page.getByRole('link', { name: 'Change' })).toHaveAttribute('href', '/auth/sign-in');
  await expect(page.getByLabel('Email or handle')).toHaveCount(0);
  await expectAccessible(page);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await landed(page, '/');
});

test('a member with two-factor signs in by code and finishes at the two-factor step', async ({ page }) => {
  const member = await person('tfa');
  const secret = `peblish-e2e-totp-${member.name}`.padEnd(32, '0');
  await seedTwoFactor(member.userId, secret);
  const mails = await mailCount(member.email);
  await askForCode(page, member.email);
  await enterCode(page, await mailedCode(member.email, mails));
  await landed(page, /\/auth\/two-factor/);
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await landed(page, '/');
  await expect(page.getByRole('banner').getByRole('button', { name: `Account: ${member.name}` })).toBeVisible();
});

test('an account whose address was never confirmed is told, once, what the code sign-in removed', async ({ page }) => {
  const { email, password } = await seedUnverified(unique('unver'));
  const mails = await mailCount(email);
  await askForCode(page, email);
  await enterCode(page, await mailedCode(email, mails));
  await landed(page, /\/auth\/signed-in/);
  await expect(page.getByRole('status')).toContainText('This address had never been confirmed');
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Continue' }).click();
  await landed(page, '/');
  // Once: the page goes straight on now.
  await page.goto('/auth/signed-in?redirect=%2Fsettings%2Faccount');
  await landed(page, '/settings/account');
  // The old password went with the claim.
  const answer = await page.request.post('/auth/password', {
    headers: { accept: 'application/json' },
    form: { identifier: email, password },
  });
  expect(await answer.json()).toEqual({ error: 'credentials.invalid' });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the code sign-in works by plain form posts, a new code included', async ({ page }) => {
    const { email } = await person('nojs');
    const first = await mailCount(email);
    await page.goto('/auth/sign-in');
    await page.getByLabel('Email or handle').fill(email);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.waitForURL('/auth/check');
    await mailedCode(email, first);
    await page.getByRole('button', { name: 'Send a new code' }).click();
    await page.waitForURL('/auth/check?sent=yes');
    await expect(page.getByRole('status')).toHaveText('We sent a new code.');
    await enterCode(page, await mailedCode(email, first + 1));
    await page.waitForURL('/');
  });
});

test('no Google button while Google is not configured; its start says so', async ({ page, request }) => {
  for (const path of ['/auth/sign-in', '/auth/sign-up']) {
    await gotoHydrated(page, path);
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  }
  const started = await request.post('/auth/google', { form: {}, maxRedirects: 0 });
  expect([started.status(), started.headers()['location']]).toEqual([303, '/auth/google?error=google.failed']);
  await gotoHydrated(page, '/auth/google?error=google.failed');
  await expect(page.getByRole('alert')).toHaveText('Google sign-in did not work. Try again.');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sign in another way' })).toHaveAttribute('href', '/auth/sign-in');
});
