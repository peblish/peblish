import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectAccessible, freshTotp, landed, signIn } from '../auth/support.ts';
import { seedAdm, signInAdmin } from '../admin/support.ts';
import type { Admin } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// Members creating communities, on the built server and the lane database: the admin turns
// communities.member_create on and off; while it is on, a member with two-factor creates one;
// with it off, without two-factor, on a session that skipped it, at the cap and over the rate
// they get the reason in place of the form. It saves a site setting
// every directory page reads, so it is a serial spec (e2e/playwright.config.ts).
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

type Seed = {
  password: string;
  suffix: string;
  people: {
    maker: { name: string; totpSecret: string };
    plain: { name: string };
    early: { name: string; totpSecret: string };
    capped: { name: string; totpSecret: string };
    rated: { name: string; totpSecret: string };
  };
};

const root = join(import.meta.dirname, '../..');
const seedScript = 'packages/core/src/testing/seed-member-create.ts';
const setting = (state: 'on' | 'off') => execFileSync('node', [seedScript, 'setting', state], { cwd: root });
const turnOnTwoFactor = (person: { name: string; totpSecret: string }) =>
  execFileSync('node', [seedScript, 'two-factor', person.name, person.totpSecret], { cwd: root });

let seed: Seed;
test.beforeAll(() => {
  seed = JSON.parse(execFileSync('node', [seedScript, 'e2e'], { cwd: root, encoding: 'utf8' })) as Seed;
});
test.afterAll(() => setting('off'));

/** Signs `page` in as `person` from the sign-in page it is on, through the two-factor step when they have it on. */
async function signInOn(page: Page, person: { name: string; totpSecret?: string }) {
  await signIn(page, `@${person.name}`, seed.password);
  if (person.totpSecret) {
    await landed(page, /\/auth\/two-factor/);
    await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(person.totpSecret));
    await page.getByRole('button', { name: 'Verify' }).click();
  }
}

/** A page signed in as `person`, through the two-factor step when they have it on. */
async function signedIn(browser: Browser, person: { name: string; totpSecret?: string }): Promise<Page> {
  const page = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await gotoHydrated(page, '/auth/sign-in');
  await signInOn(page, person);
  await landed(page, '/');
  return page;
}

/** The status /c/new answers with, before any script runs. */
async function status(page: Page) {
  const response = await page.goto('/c/new', { waitUntil: 'commit' });
  return response?.status();
}

let maker: Page;
test.beforeAll(async ({ browser }) => {
  maker = await signedIn(browser, seed.people.maker);
});
test.afterAll(async () => maker.context().close());

test('with the setting off, a member with two-factor gets no link and the page as before', async () => {
  setting('off');
  await gotoHydrated(maker, '/communities');
  await expect(maker.getByRole('link', { name: 'New community' })).toHaveCount(0);
  expect(await status(maker)).toBe(403);
  await gotoHydrated(maker, '/c/new');
  await expect(maker.getByRole('alert')).toHaveText('Only site admins can create communities.');
  await expect(maker.getByLabel('Name', { exact: true })).toHaveCount(0);
});

test('with the setting on, a member with two-factor follows the link and creates a community they own', async () => {
  setting('on');
  await gotoHydrated(maker, '/communities');
  await maker.getByRole('link', { name: 'New community' }).click();
  await maker.waitForURL('**/c/new');
  await maker.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await expect(maker.getByRole('heading', { level: 1 })).toHaveText('New community');
  // Members may create now, so the form does not say "Admin only".
  await expect(maker.getByText('Admin only')).toHaveCount(0);
  await expectAccessible(maker);
  const name = `garden_${seed.suffix}`;
  await maker.getByLabel('Name', { exact: true }).fill(name);
  await maker.getByLabel('Title').fill(`Garden ${seed.suffix}`);
  await maker.getByRole('button', { name: 'Create community' }).click();
  await maker.waitForURL(`**/c/${name}`);
  await maker.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await expect(maker.getByRole('heading', { level: 1 })).toHaveText(`Garden ${seed.suffix}`);
  // The owner may edit it.
  await gotoHydrated(maker, `/c/${name}/edit`);
  await expect(maker.getByRole('heading', { level: 1 })).toHaveText('Edit community');
});

test('without two-factor a member is told to turn it on, with a link to Security', async ({ browser }) => {
  setting('on');
  const page = await signedIn(browser, seed.people.plain);
  // The directory offers the link to every member while the setting is on; the page says what is missing.
  await gotoHydrated(page, '/communities');
  await expect(page.getByRole('link', { name: 'New community' })).toBeVisible();
  expect(await status(page)).toBe(403);
  await gotoHydrated(page, '/c/new');
  await expect(page.getByRole('alert')).toContainText('Turn on two-factor sign-in to create a community.');
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open Security settings' }).click();
  await page.waitForURL('**/settings/security');
  await page.context().close();
});

test('a session from before two-factor was turned on is told to sign in again, and signing in with it opens the form', async ({
  browser,
}) => {
  // Signing in with a code may wait out a 30 second step.
  test.setTimeout(60_000);
  setting('on');
  const page = await signedIn(browser, { name: seed.people.early.name });
  turnOnTwoFactor(seed.people.early);
  expect(await status(page)).toBe(403);
  await gotoHydrated(page, '/c/new');
  await expect(page.getByRole('alert')).toContainText('Sign in again with two-factor to create a community.');
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Sign in again' }).click();
  await landed(page, /\/auth\/sign-in\?redirect=/);
  await signInOn(page, seed.people.early);
  await landed(page, '**/c/new');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('New community');
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
  await page.context().close();
});

test('at the cap a member with two-factor is told the limit, with nothing to request yet', async ({ browser }) => {
  setting('on');
  const page = await signedIn(browser, seed.people.capped);
  expect(await status(page)).toBe(403);
  await gotoHydrated(page, '/c/new');
  await expect(page.getByRole('alert')).toHaveText('You have reached the limit of 3 communities.');
  await expect(page.getByRole('alert').getByRole('link')).toHaveCount(0);
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
  await expectAccessible(page);
  await page.context().close();
});

test('over the rate a member with two-factor is told to wait', async ({ browser }) => {
  setting('on');
  const page = await signedIn(browser, seed.people.rated);
  expect(await status(page)).toBe(403);
  await gotoHydrated(page, '/c/new');
  await expect(page.getByRole('alert')).toHaveText('You can create 2 communities a day. Try again tomorrow.');
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
  await page.context().close();
});

test('signed out, the directory offers no New community while members may create', async ({ page }) => {
  setting('on');
  await gotoHydrated(page, '/communities');
  await expect(page.getByRole('link', { name: 'New community' })).toHaveCount(0);
});

test('the admin turns members creating communities on and off from Settings', async ({ browser }) => {
  // Signing in may wait out a 30 second two-factor step the admin's code was already used in.
  test.setTimeout(60_000);
  setting('off');
  const { admin } = seedAdm('e2e') as { admin: Admin };
  const page = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await signInAdmin(page, admin);
  const box = page.getByRole('checkbox', { name: 'Members can create communities' });
  for (const on of [true, false]) {
    await gotoHydrated(page, '/admin/settings');
    await expect(box).toBeChecked({ checked: !on });
    await page.getByText('Members can create communities', { exact: true }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForURL(/saved=/);
    await expect(box).toBeChecked({ checked: on });
    await gotoHydrated(maker, '/communities');
    await expect(maker.getByRole('link', { name: 'New community' })).toHaveCount(on ? 1 : 0);
  }
  await page.context().close();
});
