import { expect, test, type Locator, type Page } from '@playwright/test';
import { postsTo } from '../admin-safety/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';
import { commentRow, rowTool, seedWorld, signedIn, type World } from './support.ts';

// A refusal or a browser verdict that no longer applies must not lock a moderator panel: once the
// moderator fixes what was refused, the next click posts. A reason of only spaces passes the
// browser's `required` but the server refuses it (reason.required), in place with scripts on or
// at the refusal address the server renders; a missing end date stops stale once the length changes.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 90_000 });
// The rail's Moderation panel shows from 1289px (side-state.ts WIDE_AT); Playwright's default window is 1280.
test.use({ viewport: { width: 1440, height: 900 } });

let world: World;
test.beforeAll(() => {
  world = seedWorld();
});

const reason = (scope: Locator) => scope.getByRole('textbox', { name: 'Reason' });

/** Spaces only, refused by the server in place: the reason box says why and is marked invalid. */
async function refuseSpaces(scope: Locator, submit: string, sent: URLSearchParams[]) {
  await reason(scope).fill('   ');
  await scope.getByRole('button', { name: submit, exact: true }).click();
  await expect(scope.getByText('Give a reason.')).toBeVisible();
  await expect(reason(scope)).toHaveAttribute('aria-invalid', 'true');
  expect(sent).toHaveLength(1);
}

async function moderator(page: Page) {
  await signedIn(page, world, world.moderator.name);
  return postsTo(page, '/modlog/act');
}

test('after a refused blank reason, a corrected one removes the comment on the next click', async ({ page }) => {
  const sent = await moderator(page);
  await gotoHydrated(page, `/post/${world.posts.author}`);
  const dialog = await rowTool(page, world.comments.spam, 'Remove comment');
  await refuseSpaces(dialog, 'Remove', sent);
  await reason(dialog).fill('Spam, affiliate links');
  await expect(reason(dialog)).not.toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByText('Give a reason.')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(commentRow(page, world.comments.spam)).toContainText('Removed by moderators');
  expect(sent).toHaveLength(2);
});

test('after a refused blank ban reason, a corrected one bans on the next click', async ({ page }) => {
  const sent = await moderator(page);
  await gotoHydrated(page, `/post/${world.posts.author}`);
  const dialog = await rowTool(page, world.comments.spam, 'Ban author', /^Ban @/);
  await refuseSpaces(dialog, 'Ban', sent);
  await reason(dialog).fill('Rule 1: spam');
  await dialog.getByRole('button', { name: 'Ban', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(sent[1]!.get('reason')).toBe('Rule 1: spam');
});

test('at a refusal address the server rendered, a corrected reason removes the post on the next click', async ({ page }) => {
  const sent = await moderator(page);
  const id = world.posts.spam;
  await gotoHydrated(page, `/post/${id}?${new URLSearchParams({ modFor: `content:${id}`, modError: 'reason.required' })}`);
  // With scripts the post's panels are dialogs, and the address opens the one it names.
  const panel = page.getByRole('dialog', { name: 'Remove post' });
  await expect(panel.getByText('Give a reason.')).toBeVisible();
  await expect(reason(panel)).toHaveAttribute('aria-invalid', 'true');
  await reason(panel).fill('Spam post');
  await expect(reason(panel)).not.toHaveAttribute('aria-invalid', 'true');
  await panel.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore post', exact: true })).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('a missing end date stops counting once the length is a fixed one, and the next click bans', async ({ page }) => {
  const sent = await moderator(page);
  await gotoHydrated(page, `/post/${world.posts.author}`);
  await page.getByRole('complementary', { name: 'About this post' }).getByRole('button', { name: 'Ban author' }).click();
  const panel = page.getByRole('dialog', { name: /^Ban @/ });
  await reason(panel).fill('Rule 2: flooding');
  await panel.getByLabel('Length').selectOption('custom');
  await panel.getByRole('button', { name: 'Ban', exact: true }).click();
  await expect(panel.getByText('Fill in this field.')).toBeVisible();
  expect(sent).toHaveLength(0);
  await panel.getByLabel('Length').selectOption('30');
  await expect(panel.getByText('Fill in this field.')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Ban', exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.get('duration')).toBe('30');
});
