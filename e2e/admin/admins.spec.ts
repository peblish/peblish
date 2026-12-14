import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { freshTotp, landed, signIn, totp } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The Admins tab (mock A): make someone of this instance an admin with a fresh authenticator code,
// refused when their two-factor is off; remove an admin with a reason; the new admin's account menu
// and inbox; the public modlog rows signed out; and no tab for a member. The last-admin rule is
// admins-last.serial.spec.ts.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
// One world, used in order: the grant, then the new admin's view, then the removal and the modlog.
// Each sign-in and each change spends a 30-second step's code, so a test may wait for the next step.
test.describe.configure({ mode: 'serial', timeout: 120_000 });

type Person = { name: string; actorId: string; totpSecret?: string };
type World = { password: string; admin: Person; other: Person; maple: Person; marten: Person };

const seed = (...args: string[]) =>
  JSON.parse(
    execFileSync('node', ['packages/core/src/testing/seed-admins.ts', ...args], {
      cwd: join(import.meta.dirname, '../..'),
      encoding: 'utf8',
    }),
  );

let world: World;
test.beforeAll(() => {
  world = seed('e2e') as World;
});
// This spec's admins go back to members, so they do not pile up in the lane database (and e2e/global-setup.ts retires any a stopped run left).
test.afterAll(() => {
  seed('retire', world.admin.name, world.other.name, world.maple.name);
});

/** Signs `who` in with their password, and their authenticator code when they have one. */
async function signedIn(page: Page, who: Person) {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${who.name}`, world.password);
  if (who.totpSecret) {
    await landed(page, /\/auth\/two-factor/);
    await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(who.totpSecret));
    await page.getByRole('button', { name: 'Verify' }).click();
  }
  await landed(page, '/');
}

/** Six digits that are no code of the steps the server accepts now. */
function wrongCode(secret: string): string {
  const good = [-1, 0, 1].map((step) => totp(secret, Date.now() + step * 30_000));
  return ['000000', '111111', '222222', '333333'].find((code) => !good.includes(code)) ?? '444444';
}

const adminRow = (page: Page, name: string) =>
  page
    .getByRole('list', { name: 'Admins' })
    .getByRole('listitem')
    .filter({ hasText: `@${name}` });

async function check(page: Page, name: string) {
  await page.getByLabel('Make someone an admin').fill(`@${name}`);
  await page.getByRole('button', { name: 'Check' }).click();
  const card = page.getByRole('region', { name: 'Confirm the new admin' });
  await expect(card).toContainText(`Make @${name} an admin?`);
  return card;
}

const fresh = async (browser: Browser) => (await browser.newContext()).newPage();

test('a wrong code empties the field and keeps the card; the current one makes the admin', async ({ page }) => {
  await signedIn(page, world.admin);
  await gotoHydrated(page, '/admin/admins');
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Admins' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(adminRow(page, world.admin.name)).toContainText('You');
  let card = await check(page, world.maple.name);
  await expect(card).toContainText('Two-factor on');
  const code = card.getByRole('textbox', { name: 'Two-factor code' });
  await code.fill(wrongCode(world.admin.totpSecret!));
  await card.getByRole('button', { name: 'Make admin' }).click();
  await landed(page, /error=admin\.code_invalid/);
  card = page.getByRole('region', { name: 'Confirm the new admin' });
  await expect(card.getByRole('alert')).toHaveText(
    'Admin powers need the newest code from your authenticator app. Enter it and try again.',
  );
  await expect(card.getByRole('textbox', { name: 'Two-factor code' })).toHaveValue('');
  await expect(adminRow(page, world.maple.name)).toHaveCount(0);

  await card.getByRole('textbox', { name: 'Two-factor code' }).fill(await freshTotp(world.admin.totpSecret!));
  await card.getByRole('button', { name: 'Make admin' }).click();
  await landed(page, /granted=/);
  await expect(page.getByRole('status').filter({ hasText: 'is an admin now' })).toHaveText(
    `@${world.maple.name} is an admin now. Their inbox tells them.`,
  );
  await expect(adminRow(page, world.maple.name)).toContainText(`made by @${world.admin.name}`);
  await expect(page.getByLabel('Make someone an admin')).toHaveValue('');
});

test('someone with two-factor off is refused with a clear message and no code field', async ({ page }) => {
  await signedIn(page, world.admin);
  await gotoHydrated(page, '/admin/admins');
  const card = await check(page, world.marten.name);
  await expect(card.getByRole('alert')).toHaveText(
    `@${world.marten.name} has two-factor off. The admin pages need it, so they can be made an admin once they turn it on in their Security settings.`,
  );
  await expect(card.getByRole('textbox', { name: 'Two-factor code' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Make admin' })).toHaveCount(0);
});

test('the new admin finds Admin in their account menu and the notice in their inbox', async ({ page }) => {
  await signedIn(page, world.maple);
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Account:/ })
    .click();
  const adminItem = page.getByRole('menu', { name: 'Account' }).getByRole('menuitem', { name: 'Admin' });
  await expect(adminItem).toBeVisible();
  await page.keyboard.press('Escape');
  // The e2e server runs no outbox worker: the seed writes the notices.
  seed('drain');
  await gotoHydrated(page, '/notifications');
  const notice = page.getByRole('listitem').filter({ hasText: 'made you an admin of this site' });
  await expect(notice).toContainText(`@${world.admin.name}`);
  await expect(notice).toContainText('The admin pages are under Admin in your account menu.');
});

test('an admin removes another with a reason; the modlog shows both changes to someone signed out', async ({ page, browser }) => {
  await signedIn(page, world.admin);
  await gotoHydrated(page, '/admin/admins');
  await adminRow(page, world.other.name)
    .getByRole('link', { name: `Remove @${world.other.name} as an admin` })
    .click();
  await landed(page, /remove=/);
  const card = page.getByTestId('admin-remove');
  await expect(card).toContainText(`Remove admin from @${world.other.name}?`);
  await card.getByRole('textbox', { name: 'Reason' }).fill('Asked to hand over while travelling.');
  await card.getByRole('textbox', { name: 'Two-factor code' }).fill(await freshTotp(world.admin.totpSecret!));
  await card.getByRole('button', { name: 'Remove admin' }).click();
  await landed(page, /removed=/);
  await expect(page.getByRole('status').filter({ hasText: 'no longer an admin' })).toHaveText(
    `@${world.other.name} is no longer an admin.`,
  );
  await expect(adminRow(page, world.other.name)).toHaveCount(0);

  const visitor = await fresh(browser);
  await gotoHydrated(visitor, '/modlog');
  const made = visitor.getByTestId('modlog-entry').filter({ hasText: `Made @${world.maple.name} an admin` });
  await expect(made).toContainText(`@${world.admin.name}`);
  const removed = visitor.getByTestId('modlog-entry').filter({ hasText: `Removed @${world.other.name} as an admin` });
  await expect(removed).toContainText('Asked to hand over while travelling.');
  await visitor.context().close();
});

test('a member gets no Admins tab, and the page refuses them', async ({ browser }) => {
  const page = await fresh(browser);
  await signedIn(page, world.marten);
  const response = await page.goto('/admin/admins');
  expect(response?.status()).toBe(403);
  await expect(page.getByText('Only site admins can manage admins.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Admins', exact: true })).toHaveCount(0);
  await page.context().close();
});
