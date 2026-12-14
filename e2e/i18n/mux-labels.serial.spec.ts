import { expect, test, type Page } from '@playwright/test';
import { closePools } from '../../packages/core/src/db/pools.ts';
import { readSetting } from '../../packages/core/src/settings/read.ts';
import { seedSetting } from '../../packages/core/src/testing/seed-a.ts';
import type { SiteBrand } from '../../packages/schema/src/site-settings.ts';
import { landed } from '../auth/support.ts';
import { seedWorld, type World } from '../modlog/support.ts';
import { gotoHydrated, recordConsole } from '../support/route-marker.ts';

// The strings Mux UI writes itself (the ui catalogue's mux.* keys, shell/labels.ts), in a German browser on a phone:
// in the server's page before it hydrates, and on the controls only scripts open (the info sheet, the report dialog).
// A phone's bar shows the info button beside a brand pack's mark, not beside the site's name as text (shell.css), so
// this sets the feddit pack, a site setting every page reads: a serial spec, which puts the setting back after.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed and site.brand (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'de-DE', viewport: { width: 390, height: 844 } });

let world: World;
let savedBrand: SiteBrand | undefined;
test.beforeAll(async () => {
  world = seedWorld();
  savedBrand = await readSetting('site.brand');
  await seedSetting('site.brand', 'feddit');
});
test.afterAll(async () => {
  if (savedBrand !== undefined) await seedSetting('site.brand', savedBrand);
  await closePools();
});

const exact = (name: string) => ({ name, exact: true });

/** Signs a world member in through the German password form, its own page since sign-in by emailed code. */
async function signedIn(page: Page, name: string) {
  await gotoHydrated(page, '/auth/password');
  await page.getByLabel('E-Mail oder Handle').fill(`@${name}`);
  await page.getByLabel('Passwort', { exact: true }).fill(world.password);
  await page.getByRole('button', exact('Anmelden')).click();
  await landed(page, '/');
}

test('the server’s page names Mux’s own controls in German before it hydrates', async ({ request }) => {
  const html = await (await request.get('/communities', { headers: { 'accept-language': 'de-DE' } })).text();
  // The drawer's button and the directory's search field clear button.
  expect(html).toMatch(/<button aria-label="Navigation öffnen"[^>]*muxui-sidebar__mobile-trigger/);
  expect(html).toMatch(/<button slot="clear" aria-label="Suche leeren"/);
  for (const english of ['Open navigation', 'Clear search']) expect(html).not.toContain(english);
});

test('the page hydrates over those names without a warning, and the drawer opens and closes by them', async ({ page }) => {
  const console = recordConsole(page);
  await gotoHydrated(page, '/communities');
  expect(console.hydrationProblems()).toEqual([]);
  await page.getByRole('button', exact('Navigation öffnen')).click();
  const drawer = page.getByRole('dialog', exact('Navigation'));
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', exact('Navigation schließen')).click();
  await expect(drawer).toBeHidden();
});

test('the info button’s sheet has a German close button', async ({ page }) => {
  await gotoHydrated(page, `/post/${world.posts.author}`);
  const button = page.getByRole('button', exact('Über diesen Beitrag'));
  await button.click();
  const sheet = page.getByRole('dialog', exact('Über diesen Beitrag'));
  await expect(sheet).toHaveAttribute('data-muxui-presentation', 'sheet');
  await sheet.getByRole('button', exact('Dialog schließen')).click();
  await expect(sheet).toBeHidden();
  await expect(button).toBeFocused();
});

test('the report dialog has a German close button', async ({ page }) => {
  await signedIn(page, world.bystander.name);
  await gotoHydrated(page, `/post/${world.posts.author}`);
  const report = page.getByRole('link', exact('Melden')).first();
  await report.click();
  const dialog = page.getByRole('dialog', exact('Beitrag melden'));
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', exact('Dialog schließen')).click();
  await expect(dialog).toBeHidden();
  await expect(report).toBeFocused();
});
