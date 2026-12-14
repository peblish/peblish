import { expect, test, type Page } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';
import { seedWorld, signedIn, type World } from '../modlog/support.ts';

// A post's pins, among a moderator's tools (mod-tools.tsx): Pin in community for the community's moderators (and
// admins), each a dialog like the others, turning into its Unpin once set. Pin to Home changes every Home, so its
// spec is serial (feeds/pins.serial.spec.ts). On the
// modlog world (seed-modf.ts), on the author's post, so mod-tools.spec.ts's spam post is left alone.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 60_000 });

let world: World;
test.beforeAll(() => {
  world = seedWorld();
});

const post = () => `/post/${world.posts.author}`;
const moderation = (page: Page) => page.getByRole('complementary', { name: 'About this post' }).getByRole('region', { name: 'Moderation' });
const pinnedFlag = (page: Page) => page.locator('.post-flags').getByText('Pinned', { exact: true });

/** Opens a tool from the aside's Moderation panel and confirms its dialog with `submit`. */
async function act(page: Page, tool: string, dialog: string, submit: string) {
  await moderation(page).getByRole('button', { name: tool, exact: true }).click();
  const shown = page.getByRole('dialog', { name: dialog, exact: true });
  await shown.getByRole('button', { name: submit, exact: true }).click();
  await expect(shown).toHaveCount(0);
}

test('a moderator pins the post in the community and takes the pin off; Pin to Home is not theirs', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  await expect(moderation(page).getByRole('button', { name: 'Pin to Home' })).toHaveCount(0);
  await expect(pinnedFlag(page)).toHaveCount(0);

  await act(page, 'Pin in community', `Pin in !${world.community.handle}`, 'Pin');
  await expect(pinnedFlag(page)).toBeVisible();
  await act(page, 'Unpin from community', `Unpin from !${world.community.handle}`, 'Unpin');
  await expect(pinnedFlag(page)).toHaveCount(0);
  await expect(moderation(page).getByRole('button', { name: 'Pin in community' })).toBeVisible();
});

test('a visitor reads the pins in the community’s public modlog', async ({ browser }) => {
  const visitor = await (await browser.newContext()).newPage();
  await gotoHydrated(visitor, `/modlog?community=${world.community.handle}`);
  const entries = visitor.getByTestId('modlog-entry');
  await expect(entries.filter({ hasText: /Pinned post/ })).toHaveCount(1);
  await expect(entries.filter({ hasText: 'Unpinned post' })).toHaveCount(1);
  await visitor.context().close();
});

test('where the rail gives way, Mod tools has Pin in community among the rest, after Lock post', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  await page.getByRole('button', { name: 'Mod tools' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Remove post', 'Lock post', 'Pin in community', 'Ban author']);
});

test('a member who moderates nothing sees no pin', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedIn(page, world, world.bystander.name);
  await gotoHydrated(page, post());
  await expect(page.getByRole('button', { name: /^Pin / })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Moderation' })).toHaveCount(0);
});
