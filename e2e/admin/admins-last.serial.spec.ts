import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { freshTotp, landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The last usable admin cannot step down: the tab offers no Step down and says why, naming the other
// admin who cannot use the admin pages, and a post made anyway is refused; nor can they turn two-factor
// off. The lane database holds every other spec's admins, so this spec makes them members for its run
// and gives them back after: it is serial, so no other spec runs meanwhile. The world's second admin
// stays one for the run, with two-factor off.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

const root = join(import.meta.dirname, '../..');
const seed = (...args: string[]) =>
  JSON.parse(execFileSync('node', ['packages/core/src/testing/seed-admins.ts', ...args], { cwd: root, encoding: 'utf8' }));

type Person = { name: string; actorId: string; totpSecret?: string };
let world: { password: string; admin: Person; other: Person };
test.beforeAll(() => {
  world = seed('e2e');
  seed('solo', world.admin.name, world.other.name);
});
// The admins made members come back, and this spec's own two go (a stopped run is mended by e2e/global-setup.ts).
test.afterAll(() => {
  seed('restore');
  seed('retire', world.admin.name, world.other.name);
});

test('the only admin is told to make another before stepping down, and a step-down post is refused', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${world.admin.name}`, world.password);
  await landed(page, /\/auth\/two-factor/);
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(world.admin.totpSecret!));
  await page.getByRole('button', { name: 'Verify' }).click();
  await landed(page, '/');

  await gotoHydrated(page, '/admin/admins');
  const mine = page
    .getByRole('list', { name: 'Admins' })
    .getByRole('listitem')
    .filter({ hasText: `@${world.admin.name}` });
  await expect(mine).toContainText('Only admin');
  await expect(mine).toContainText(
    `You are the only admin who can use the admin pages: @${world.other.name} has two-factor off. Make another admin, or have them fix that, before you can step down.`,
  );
  await expect(mine.getByRole('link', { name: 'Step down' })).toHaveCount(0);

  // Posted anyway (an old tab, a crafted form): core refuses, and the card says why.
  await gotoHydrated(page, `/admin/admins?remove=${world.admin.actorId}`);
  const card = page.getByTestId('admin-remove');
  await expect(card).toContainText('Step down as admin?');
  await card.getByRole('textbox', { name: 'Two-factor code' }).fill(await freshTotp(world.admin.totpSecret!));
  await card.getByRole('button', { name: 'Step down' }).click();
  await landed(page, /error=admin\.last/);
  await expect(page.getByTestId('admin-remove').getByRole('alert')).toHaveText(
    'There would be no admin left who can use the admin pages. Make another admin first.',
  );
  await expect(mine).toContainText('Only admin');
});

test('the only usable admin cannot turn two-factor off, and is told to make another admin first', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${world.admin.name}`, world.password);
  await landed(page, /\/auth\/two-factor/);
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(world.admin.totpSecret!));
  await page.getByRole('button', { name: 'Verify' }).click();
  await landed(page, '/');

  await gotoHydrated(page, '/settings/security');
  const form = page.getByRole('form', { name: 'Turn off' });
  await form.getByLabel('Password', { exact: true }).fill(world.password);
  await form.getByRole('button', { name: 'Turn off' }).click();
  await expect(form.getByRole('alert').first()).toHaveText(
    'You are the only admin who can use the admin pages. Make another admin first, on the Admins tab.',
  );
  await gotoHydrated(page, '/settings/security');
  await expect(page.getByRole('form', { name: 'Turn off' })).toBeVisible();
});
