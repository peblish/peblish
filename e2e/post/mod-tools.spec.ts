import { expect, test, type Page } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';
import { seedWorld, signedIn, type World } from '../modlog/support.ts';

// A moderator's tools for a post sit in the page's aside, as the Moderation panel's Remove post (or Restore post), Pin
// in community (pins.spec.ts) and Ban author; where the rail gives way, the action row's Mod tools menu has the same. Each opens its form in a
// dialog, which a person card's Ban (?modFor=ban:<person>#mod-ban-<post>) opens too. Without scripts the post keeps
// its own panels. On the modlog world (seed-modf.ts): the spammer's post is removed, restored and its author banned.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 60_000 });

let world: World;
test.beforeAll(() => {
  world = seedWorld();
});

const post = () => `/post/${world.posts.spam}`;
const rail = (page: Page) => page.getByRole('complementary', { name: 'About this post' });
const moderation = (page: Page) => rail(page).getByRole('region', { name: 'Moderation' });
const modTools = (page: Page) => page.getByRole('button', { name: 'Mod tools' });
const banDialog = (page: Page) => page.getByRole('dialog', { name: `Ban @${world.spammer.name} from !${world.community.handle}` });
const banLink = () => `${post()}?${new URLSearchParams({ modFor: `ban:${world.spammer.actorId}` })}#mod-ban-${world.posts.spam}`;

test('at 1440 the aside opens with Moderation: its buttons side by side, wrapping, remove and restore the post in a dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  await expect(rail(page).getByRole('heading').first()).toHaveText('Moderation');
  const remove = moderation(page).getByRole('button', { name: 'Remove post' });
  const lock = moderation(page).getByRole('button', { name: 'Lock post' });
  await expect(moderation(page).getByRole('button', { name: 'Ban author' })).toBeVisible();
  expect((await remove.boundingBox())!.y).toBe((await lock.boundingBox())!.y);
  await expect(modTools(page)).toBeHidden();
  await expect(page.getByTestId('post-moderate')).toHaveCount(0);

  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Remove post' });
  await dialog.getByRole('textbox', { name: 'Reason' }).fill('Spam, affiliate links');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/Removed\. Only moderators/)).toBeVisible();

  await moderation(page).getByRole('button', { name: 'Restore post' }).click();
  const restore = page.getByRole('dialog', { name: 'Restore post' });
  await restore.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(restore).toHaveCount(0);
  await expect(page.getByText(/Removed\. Only moderators/)).toHaveCount(0);
  await expect(moderation(page).getByRole('button', { name: 'Remove post' })).toBeVisible();
});

test('a person card’s ban link opens the ban dialog, beside the rail and on a phone', async ({ page }) => {
  await signedIn(page, world, world.moderator.name);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await gotoHydrated(page, banLink());
    await expect(banDialog(page)).toBeVisible();
    await expect(banDialog(page).getByRole('button', { name: 'Ban', exact: true })).toBeInViewport();
    await banDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(banDialog(page)).toHaveCount(0);
  }
});

test('where the rail gives way (1000, and a phone at 390) Mod tools in the action row has the same tools, and bans', async ({ page }) => {
  await signedIn(page, world, world.moderator.name);
  for (const size of [
    { width: 1000, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await gotoHydrated(page, post());
    await expect(rail(page)).toBeHidden();
    await modTools(page).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Remove post', 'Lock post', 'Pin in community', 'Ban author']);
    await page.getByRole('menuitem', { name: 'Ban author' }).click();
    await expect(banDialog(page)).toBeVisible();
    await banDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(banDialog(page)).toHaveCount(0);
    await expect(modTools(page)).toBeFocused();
  }
  // On the phone, the ban itself.
  await modTools(page).click();
  await page.getByRole('menuitem', { name: 'Ban author' }).click();
  await banDialog(page).getByRole('textbox', { name: 'Reason' }).fill('Rule 1: spam');
  await banDialog(page).getByRole('button', { name: 'Ban', exact: true }).click();
  await expect(banDialog(page)).toHaveCount(0);
});

test('with the sidebar folded, Mod tools shows exactly where the rail does not: below 1289, as beside the open one', async ({
  page,
  baseURL,
}) => {
  await signedIn(page, world, world.moderator.name);
  await page.context().addCookies([{ name: 'peblish_side', value: 'rail', url: baseURL! }]);
  for (const width of [1295, 1289, 1288, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    await gotoHydrated(page, post());
    await expect(rail(page), `${width}px`).toBeVisible({ visible: width >= 1289 });
    await expect(modTools(page), `${width}px`).toBeVisible({ visible: width < 1289 });
  }
});

test('the info button’s panel has the post’s times and facts, not the Moderation panel', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  await page.getByRole('button', { name: 'About this post', exact: true }).click();
  const info = page.getByRole('dialog', { name: 'About this post', exact: true });
  await expect(info).toContainText('Posted');
  await expect(info.getByRole('heading', { name: 'Moderation' })).toHaveCount(0);
});

test('without scripts the post keeps its own panels, the ban link lands on the open ban form and Lock post locks; the aside’s and the menu are not drawn', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/auth/password');
  await page.getByLabel('Email or handle').fill(`@${world.moderator.name}`);
  await page.getByLabel('Password', { exact: true }).fill(world.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('/');
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1000, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await page.goto(post());
    await expect(page.getByTestId('post-moderate').getByRole('link', { name: 'Remove post', exact: true })).toBeVisible();
    await expect(page.getByTestId('post-moderate').getByRole('link', { name: 'Lock post', exact: true })).toBeVisible();
    // Sent, and not drawn.
    for (const tools of [page.locator('.mod-rail'), page.locator('.mod-menu')]) {
      await expect(tools).toHaveCount(1);
      await expect(tools).toBeHidden();
    }
  }
  await page.goto(banLink());
  const panel = page.locator(`#mod-ban-${world.posts.spam}`);
  await expect(panel.getByRole('textbox', { name: 'Reason' })).toBeVisible();
  await expect(panel).toBeInViewport();

  // Lock post is a plain form in place too: its link opens it, and the post answers 303 with Unlock post in its place.
  await page.goto(post());
  await page.getByTestId('post-moderate').getByRole('link', { name: 'Lock post', exact: true }).click();
  await page.locator(`#mod-lock-${world.posts.spam}`).getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.locator('.post-flags').getByText('Locked', { exact: true })).toBeVisible();
  await page.getByTestId('post-moderate').getByRole('link', { name: 'Unlock post', exact: true }).click();
  await page.locator(`#mod-lock-${world.posts.spam}`).getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('.post-flags').getByText('Locked', { exact: true })).toHaveCount(0);
  await context.close();
});

test('a member who moderates nothing sees neither the panel nor Mod tools', async ({ page }) => {
  await signedIn(page, world, world.bystander.name);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1000, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await gotoHydrated(page, post());
    await expect(page.getByRole('heading', { name: 'Moderation' })).toHaveCount(0);
    await expect(page.locator('.mod-menu')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ban author' })).toHaveCount(0);
  }
});
