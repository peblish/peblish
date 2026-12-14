import { expect, test, type Page, type Route } from '@playwright/test';
import { seedAdm, signInAdmin } from '../admin/support.ts';
import type { Admin } from '../auth/support.ts';
import { radioLabel } from '../composer/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// Boxes ticked in more than one checkbox group of a server-rendered form before the page's scripts have
// run are all kept when they take over: each group still shows its boxes, the parts of the form that
// follow the choice show, and the form posts every box. The form is the new API token form, which needs
// the site's API on, a setting other specs see: so this runs in the serial project and puts it back.
// Seeds the lane database, so against a remote BASE_URL it skips.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');

/** Presses the API switch's `label` button on the admin Settings tab, if it shows; whether it did. */
async function pressApiSwitch(page: Page, label: string): Promise<boolean> {
  await gotoHydrated(page, '/admin/settings');
  const button = page.locator('[data-switch="api.enabled"]').getByRole('button', { name: label });
  if (!(await button.isVisible())) return false;
  await button.click();
  await page.waitForURL(/saved=/);
  return true;
}

/** Holds back every script the page asks for until the returned function is called; later ones pass at once. */
async function holdScripts(page: Page): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/*', async (route: Route) => {
    if (route.request().resourceType() === 'script') await gate;
    await route.continue();
  });
  return release;
}

test('boxes ticked in two groups before the page hydrates are all kept, followed and posted', async ({ browser }) => {
  // The admin's sign-in may wait for the next 30-second TOTP step (e2e/auth/support.ts freshTotp).
  test.setTimeout(90_000);
  const { admin } = seedAdm('e2e-switches') as { admin: Admin };
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAdmin(page, admin);
  const turnedOn = await pressApiSwitch(page, 'Turn the API on');
  try {
    const release = await holdScripts(page);
    // Opened at "Choose exactly", so the boxes show (and decide) before the script runs.
    await page.goto('/settings/api-tokens/new?exact=1', { waitUntil: 'commit' });
    const first = page.getByRole('group', { name: 'Your account' }).getByRole('checkbox', { name: /account:write$/ });
    const second = page.getByRole('group', { name: 'Site admin' }).getByRole('checkbox', { name: /admin:read$/ });
    await radioLabel(first).click();
    await radioLabel(second).click();
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.dataset.hydrated)).toBeUndefined();

    release();
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached', timeout: 30_000 });
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
    await expect(page.getByRole('group', { name: 'Reading' }).getByRole('checkbox')).toBeChecked();
    // What follows an admin scope: the code field, and no year-long expiry.
    const code = page.getByRole('textbox', { name: 'Two-factor code' });
    await expect(code).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Expires' }).getByRole('option', { name: 'in 1 year' })).toBeDisabled();

    // What the form posts, kept from the server so no token is made.
    let sent: URLSearchParams | undefined;
    await page.route('**/settings/api-tokens', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent = new URLSearchParams(route.request().postData() ?? '');
      await route.abort();
    });
    await page.getByRole('textbox', { name: 'Name' }).fill('Chosen early');
    await code.fill('000000');
    await page.getByRole('button', { name: 'Create token' }).click();
    await expect.poll(() => sent?.getAll('scopes').toSorted()).toEqual(['account:write', 'admin:read', 'read']);
    expect(sent?.get('exact')).toBe('1');
  } finally {
    // Other specs share this database: put the switch back as it was.
    if (turnedOn) await pressApiSwitch(page, 'Turn the API off');
    await context.close();
  }
});
