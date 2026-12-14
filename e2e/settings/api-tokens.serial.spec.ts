import { expect, test, type Page } from '@playwright/test';
import { seedAdm, signInAdmin } from '../admin/support.ts';
import { freshTotp, totp, unique, type Admin } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The API tokens tab through the real page: an admin turns the site's API on, makes a token from the admin
// preset with a code from the authenticator, sees it once, finds it among the cards and revokes it. Turning the API on is a site setting other specs
// see, so this runs in the serial project, and puts the setting back as it found it.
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

test('a token made from a preset shows once, is listed, and can be revoked', async ({ browser }) => {
  // The admin's sign-in may wait for the next 30-second TOTP step (e2e/auth/support.ts freshTotp).
  test.setTimeout(90_000);
  const { admin } = seedAdm('e2e-switches') as { admin: Admin };
  const page = await (await browser.newContext()).newPage();
  await signInAdmin(page, admin);
  const turnedOn = await pressApiSwitch(page, 'Turn the API on');
  try {
    await gotoHydrated(page, '/settings/account');
    await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'API tokens' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'API tokens' })).toBeVisible();

    await page.getByRole('link', { name: 'New token' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'New API token' })).toBeVisible();
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    const name = unique('Ban sync');
    await page.getByRole('textbox', { name: 'Name' }).fill(name);
    // The code field shows only while an admin scope is chosen.
    const code = page.getByRole('textbox', { name: 'Two-factor code' });
    await expect(code).toHaveCount(0);
    // Signed in with a two-factor code, so the admin preset is open.
    await page.getByText('Admin tool', { exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Admin tool' })).toBeChecked();
    await expect(code).toBeVisible();

    // A wrong code keeps the form and its choices, and empties the field for the next one.
    const accepted = [-1, 0, 1].map((offset) => totp(admin.totpSecret, Date.now() + offset * 30_000));
    await code.fill(['000000', '111111', '222222', '333333'].find((each) => !accepted.includes(each)) ?? '444444');
    await page.getByRole('button', { name: 'Create token' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Admin powers need the newest code' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Admin tool' })).toBeChecked();
    await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue(name);
    await expect(code).toHaveValue('');

    // Sign-in spent this step's code; freshTotp gives the next one.
    await code.fill(await freshTotp(admin.totpSecret));
    await page.getByRole('button', { name: 'Create token' }).click();
    await page.waitForURL(/\/settings\/api-tokens$/);

    const token = (await page.getByTestId('new-token').textContent()) ?? '';
    expect(token).toMatch(/^pblp_[0-9A-Za-z]{43}_[0-9A-Za-z]{6}$/);
    expect(page.url()).not.toContain(token);
    const card = page.getByTestId('token').filter({ hasText: name });
    await expect(card).toContainText('read admin:read admin:reports admin:bans');
    await expect(card.getByText('New', { exact: true })).toBeVisible();

    // Shown once: the list comes back without it.
    await page.reload();
    await expect(card).toBeVisible();
    await expect(page.getByTestId('new-token')).toHaveCount(0);
    await expect(page.getByText(token)).toHaveCount(0);

    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await card.getByRole('button', { name: `Revoke ${name}` }).click();
    const dialog = page.getByRole('dialog', { name: `Revoke ${name}?` });
    await expect(dialog).toContainText('Anything using this token stops working at once.');
    await dialog.getByRole('button', { name: 'Revoke token' }).click();
    await page.waitForURL(/revoked=1/);
    await expect(page.getByRole('status').filter({ hasText: 'Token revoked.' })).toBeVisible();
    await expect(card).toHaveCount(0);
  } finally {
    // Other specs share this database: put the switch back as it was.
    if (turnedOn) await pressApiSwitch(page, 'Turn the API off');
    await page.context().close();
  }
});
