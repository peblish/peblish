import { expect, test, type Page } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';
import { freshPage, seedWorld, signedIn, type World } from '../modlog/support.ts';

// Lock a post (mock A, 2026-12-12): Lock post beside Pin among a moderator's tools, the aside's Moderation panel and,
// where the rail gives way, Mod tools, each opening a short dialog; Unlock post in its place once locked. A lock
// stops every new comment, and its modlog row is public. On the modlog world (seed-modf.ts), on the author's post.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 60_000 });

let world: World;
test.beforeAll(() => {
  world = seedWorld();
});

const post = () => `/post/${world.posts.author}`;
const moderation = (page: Page) => page.getByRole('complementary', { name: 'About this post' }).getByRole('region', { name: 'Moderation' });
const lockedFlag = (page: Page) => page.locator('.post-flags').getByText('Locked', { exact: true });
const LOCKED = 'This post is locked. It takes no new comments.';

test('a moderator locks the post from the Moderation panel and unlocks it again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  await expect(moderation(page).getByRole('button')).toHaveText(['Remove post', 'Lock post', 'Pin in community', 'Ban author']);
  await expect(page.getByRole('form', { name: 'Reply' })).toBeVisible();

  await moderation(page).getByRole('button', { name: 'Lock post', exact: true }).click();
  const lock = page.getByRole('dialog', { name: 'Lock post', exact: true });
  await expect(lock).toContainText('No one can comment on it, moderators included. Its comments stay.');
  await lock.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(lock).toHaveCount(0);
  await expect(lockedFlag(page)).toBeVisible();
  await expect(page.getByText(LOCKED).last()).toBeVisible();
  await expect(page.getByRole('form', { name: 'Reply' })).toHaveCount(0);

  await moderation(page).getByRole('button', { name: 'Unlock post', exact: true }).click();
  const unlock = page.getByRole('dialog', { name: 'Unlock post', exact: true });
  await expect(unlock).toContainText('People can comment on it again.');
  await unlock.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(unlock).toHaveCount(0);
  await expect(lockedFlag(page)).toHaveCount(0);
  await expect(moderation(page).getByRole('button', { name: 'Lock post', exact: true })).toBeVisible();
});

test('where the rail gives way, Mod tools locks and unlocks it', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await signedIn(page, world, world.moderator.name);
  await gotoHydrated(page, post());
  const tools = page.getByRole('button', { name: 'Mod tools' });
  await tools.click();
  await expect(page.getByRole('menuitem')).toHaveText(['Remove post', 'Lock post', 'Pin in community', 'Ban author']);
  await page.getByRole('menuitem', { name: 'Lock post' }).click();
  const lock = page.getByRole('dialog', { name: 'Lock post', exact: true });
  await lock.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(lock).toHaveCount(0);
  await expect(lockedFlag(page)).toBeVisible();

  await tools.click();
  await page.getByRole('menuitem', { name: 'Unlock post' }).click();
  const unlock = page.getByRole('dialog', { name: 'Unlock post', exact: true });
  await unlock.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(unlock).toHaveCount(0);
  await expect(lockedFlag(page)).toHaveCount(0);
});

test('a comment sent after the lock is refused, and a second Lock is told the post is locked already', async ({ browser }) => {
  const member = await freshPage(browser);
  await member.setViewportSize({ width: 1440, height: 900 });
  await signedIn(member, world, world.bystander.name);
  await gotoHydrated(member, post());
  const bar = member.getByRole('form', { name: 'Reply' });
  await bar.getByRole('textbox', { name: 'Reply' }).fill(`After the lock ${world.suffix}`);

  // The moderator's page opened before the lock keeps its Lock post button.
  const moderator = await freshPage(browser);
  await moderator.setViewportSize({ width: 1440, height: 900 });
  await signedIn(moderator, world, world.moderator.name);
  await gotoHydrated(moderator, post());
  const stale = await freshPage(browser);
  await stale.setViewportSize({ width: 1440, height: 900 });
  await stale.context().addCookies(await moderator.context().cookies());
  await gotoHydrated(stale, post());

  await moderation(moderator).getByRole('button', { name: 'Lock post', exact: true }).click();
  await moderator.getByRole('dialog', { name: 'Lock post' }).getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(lockedFlag(moderator)).toBeVisible();

  await bar.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(member.getByText(LOCKED).first()).toBeVisible();
  await gotoHydrated(member, post());
  await expect(member.getByText(`After the lock ${world.suffix}`)).toHaveCount(0);

  await moderation(stale).getByRole('button', { name: 'Lock post', exact: true }).click();
  const again = stale.getByRole('dialog', { name: 'Lock post' });
  await again.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(again.getByRole('alert')).toHaveText('This post is already locked.');
  for (const page of [member, moderator, stale]) await page.context().close();
});

test('the lock is in the public modlog without a reason, and a member has no Lock', async ({ browser }) => {
  const visitor = await freshPage(browser);
  await gotoHydrated(visitor, `/modlog?community=${world.community.handle}`);
  const entries = visitor.getByTestId('modlog-entry');
  await expect(entries.filter({ hasText: /Locked post/ }).first()).toBeVisible();
  await expect(entries.filter({ hasText: 'Unlocked post' }).first()).toBeVisible();
  await visitor.context().close();

  const member = await freshPage(browser);
  await member.setViewportSize({ width: 1440, height: 900 });
  await signedIn(member, world, world.bystander.name);
  await gotoHydrated(member, post());
  await expect(member.getByRole('button', { name: /^(Un)?[Ll]ock post$/ })).toHaveCount(0);
  await member.context().close();
});
