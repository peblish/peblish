import { expect, test, type Page } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';
import { commentRow, rowTool, seedWorld, signedIn, type World } from '../modlog/support.ts';

// A moderator's tools for a comment: in a thread (the post page's, the comment page's) and in a profile's comments,
// after Copy link and Share in the row's More actions menu, under Mod tools, each opening its form in a dialog; a
// removed comment's row keeps the menu for Restore. The comment's own page has the post's aside, with the comment's
// Moderation panel for a moderator, and Mod tools in the comment's action row where the aside gives way. Without
// scripts the forms stay in the row. On the modlog world (seed-modf.ts): the spammer's comment under the author's post.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 60_000 });

let world: World;
test.beforeAll(() => {
  world = seedWorld();
});

const post = () => `/post/${world.posts.author}`;
const commentPage = () => `/post/${world.posts.author}/comments/${world.comments.spam}`;
const more = (page: Page) => commentRow(page, world.comments.spam).getByRole('button', { name: 'More actions' }).first();
const rail = (page: Page) => page.getByRole('complementary', { name: 'About this post' });
const modTools = (page: Page) => page.getByRole('button', { name: 'Mod tools' });
const banTitle = () => `Ban @${world.spammer.name} from !${world.community.handle}`;

test('a thread row’s menu has Copy link, then Mod tools: Remove comment opens a dialog, removes, and the menu then offers Restore', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  const row = commentRow(page, world.comments.spam);
  // The forms in place are for a browser without scripts.
  await expect(row.getByTestId('comment-moderate')).toHaveCount(0);
  await more(page).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem').first()).toHaveText('Copy link');
  await expect(menu.getByRole('separator')).toHaveCount(1);
  await expect(menu.getByText('Mod tools', { exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem').filter({ hasNotText: /Copy link|Share/ })).toHaveText(['Remove comment', 'Ban author']);
  await page.keyboard.press('Escape');
  await expect(more(page)).toBeFocused();

  // Cancel gives focus back to the row's button.
  let dialog = await rowTool(page, world.comments.spam, 'Remove comment');
  await dialog.getByRole('textbox', { name: 'Reason' }).pressSequentially('Spam');
  await expect(dialog.getByRole('textbox', { name: 'Reason' })).toHaveValue('Spam');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(more(page)).toBeFocused();

  dialog = await rowTool(page, world.comments.spam, 'Remove comment');
  await dialog.getByRole('textbox', { name: 'Reason' }).fill('Spam, affiliate links');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('Removed by moderators');
  // The removed row is quiet (no vote, no Copy link), and its menu holds the tools alone.
  await more(page).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Restore comment', 'Ban author']);
  await page.getByRole('menuitem', { name: 'Restore comment' }).click();
  dialog = page.getByRole('dialog', { name: 'Restore comment' });
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText(`Buy now ${world.suffix}`);
});

test('a member who moderates nothing has Copy link alone in a row’s menu', async ({ page }) => {
  await signedIn(page, world, world.bystander.name);
  await gotoHydrated(page, post());
  await more(page).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Copy link']);
  await expect(page.getByRole('menu').getByText('Mod tools')).toHaveCount(0);
});

test('a profile’s comment row keeps Reply, Report and Block, and has the same More actions menu with the tools', async ({ page }) => {
  await signedIn(page, world, world.moderator.name);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await gotoHydrated(page, `/u/${world.spammer.name}?tab=comments`);
    const row = commentRow(page, world.comments.spam);
    const actions = row.locator('.prof-comment-actions');
    await expect(actions.getByRole('link', { name: 'Reply' })).toBeVisible();
    await expect(actions.getByRole('link', { name: 'Report' })).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Block' })).toBeVisible();
    await expect(row.getByTestId('comment-moderate')).toHaveCount(0);
    const button = actions.getByRole('button', { name: 'More actions' });
    // The thread's button, its look and class.
    await expect(button).toHaveClass(/pb-comment__menu/);
    if (size.width === 390) {
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    await button.click();
    await expect(page.getByRole('menu').getByText('Mod tools', { exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem')).toHaveText(['Remove comment', 'Ban author']);
    await page.getByRole('menuitem', { name: 'Ban author' }).click();
    const dialog = page.getByRole('dialog', { name: banTitle() });
    await expect(dialog.getByRole('button', { name: 'Ban', exact: true })).toBeInViewport();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
  }
});

test('the comment page has the post’s aside for every reader; a moderator’s starts with the comment’s Moderation', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // A reader who is signed out.
  const reader = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await gotoHydrated(reader, commentPage());
  await expect(rail(reader).getByRole('heading')).toHaveText(['Posted in', 'In this thread']);
  await expect(rail(reader)).toContainText('Started by');
  await expect(reader.getByRole('heading', { name: 'Moderation' })).toHaveCount(0);
  await reader.context().close();

  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, commentPage());
  await expect(rail(page).getByRole('heading')).toHaveText(['Moderation', 'Posted in', 'In this thread']);
  const moderation = rail(page).getByRole('region', { name: 'Moderation' });
  await expect(moderation.getByRole('button')).toHaveText(['Remove comment', 'Ban author']);
  await expect(modTools(page)).toBeHidden();
  // The comment's own row leaves them to the aside: its menu has Copy link alone.
  await more(page).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Copy link']);
  await page.keyboard.press('Escape');
  await moderation.getByRole('button', { name: 'Ban author' }).click();
  const dialog = page.getByRole('dialog', { name: banTitle() });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('where the aside gives way (1000), Mod tools in the comment’s action row has the same two; a person card’s ban link opens its dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, commentPage());
  await expect(rail(page)).toBeHidden();
  const tools = commentRow(page, world.comments.spam).getByRole('button', { name: 'Mod tools' });
  await tools.click();
  await expect(page.getByRole('menuitem')).toHaveText(['Remove comment', 'Ban author']);
  await page.getByRole('menuitem', { name: 'Ban author' }).click();
  const dialog = page.getByRole('dialog', { name: banTitle() });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tools).toBeFocused();
  // The header's info button has the thread's facts, not the tools.
  await page.getByRole('button', { name: 'About this post', exact: true }).click();
  const info = page.getByRole('dialog', { name: 'About this post', exact: true });
  await expect(info).toContainText('Posted');
  await expect(info.getByRole('heading', { name: 'Moderation' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // As the card builds it (-cards/ban-href.ts): one dialog, the comment's.
  await gotoHydrated(
    page,
    `${commentPage()}?${new URLSearchParams({ modFor: `ban:${world.spammer.actorId}` })}#mod-ban-${world.comments.spam}`,
  );
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: banTitle() })).toBeVisible();
});

test('without scripts a thread row keeps its forms in place, and the menu is not drawn', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto('/auth/password');
  await page.getByLabel('Email or handle').fill(`@${world.moderator.name}`);
  await page.getByLabel('Password', { exact: true }).fill(world.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('/');
  await page.goto(post());
  const row = commentRow(page, world.comments.spam);
  await expect(row.getByTestId('comment-moderate').getByRole('link', { name: 'Remove comment', exact: true })).toBeVisible();
  await expect(row.getByTestId('comment-moderate').getByRole('link', { name: /^Ban from !/ })).toBeVisible();
  await expect(row.getByRole('button', { name: 'More actions' })).toBeHidden();
  await context.close();
});

test('Ban author from a thread row bans the comment’s author', async ({ page }) => {
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  const dialog = await rowTool(page, world.comments.spam, 'Ban author', banTitle());
  await dialog.getByRole('textbox', { name: 'Reason' }).fill('Rule 1: spam');
  await dialog.getByRole('button', { name: 'Ban', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await gotoHydrated(page, `/modlog?community=${world.community.handle}`);
  await expect(page.getByTestId('modlog-entry').filter({ hasText: 'Banned from community' })).toContainText('Rule 1: spam');
});
