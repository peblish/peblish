import { expect, test, type Page } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';
import { seedWorld, signedInAdmin, type World } from '../modlog/support.ts';

// Pinned posts lead the first page of their list, once, with the Pinned badge: Home and Local a site admin's pins,
// a community's page its own (core feeds/read.ts, `pinned`). A Home pin changes every Home, so this spec is serial:
// no other spec counts Home's rows while it holds one. On the modlog world (seed-modf.ts): the admin pins the
// author's post, in a community on this server, from the post's moderator tools, and takes the pins off at the end.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 90_000 });

let world: World;
test.beforeAll(() => {
  world = seedWorld();
});

const post = () => `/post/${world.posts.author}`;
const moderation = (page: Page) => page.getByRole('complementary', { name: 'About this post' }).getByRole('region', { name: 'Moderation' });
const rows = (page: Page) => page.locator('.feed-list > li');
const pinnedRow = (page: Page) => page.locator(`.feed-list > li[data-post="${world.posts.author}"]`);

/** Opens a tool from the aside's Moderation panel and confirms its dialog with `submit`. */
async function act(page: Page, tool: string, dialog: string, submit: string) {
  await moderation(page).getByRole('button', { name: tool, exact: true }).click();
  const shown = page.getByRole('dialog', { name: dialog, exact: true });
  await shown.getByRole('button', { name: submit, exact: true }).click();
  await expect(shown).toHaveCount(0);
}

/** The list leads with the pinned post, badged, and holds it once. */
async function leads(page: Page, path: string) {
  await gotoHydrated(page, path);
  await expect(rows(page).first(), path).toHaveAttribute('data-post', world.posts.author);
  await expect(pinnedRow(page), path).toHaveCount(1);
  await expect(pinnedRow(page).getByText('[pinned]', { exact: true }), path).toBeVisible();
}

test('a site admin pins a post to Home: it leads Home and Local in every sort, once, and page 2 goes on without it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedInAdmin(page, world);
  await gotoHydrated(page, post());
  await act(page, 'Pin to Home', 'Pin to Home', 'Pin');
  for (const path of ['/', '/?sort=new', '/?sort=old', '/?sort=top&period=1h', '/local', '/local?sort=old']) await leads(page, path);

  // The next page's address, as a browser without scripts follows it.
  const cursor = await page.evaluate(async () => {
    const response = await fetch('/?sort=new', { headers: { accept: 'text/html' } });
    return /cursor=([^"&]+)/.exec(await response.text())?.[1] ?? null;
  });
  expect(cursor).not.toBeNull();
  await gotoHydrated(page, `/?sort=new&cursor=${cursor}`);
  await expect(rows(page).first()).toBeVisible();
  await expect(pinnedRow(page)).toHaveCount(0);
});

test('a pin in the community leads its page, badged, once; the post page shows Pinned for either pin', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedInAdmin(page, world);
  await gotoHydrated(page, post());
  await expect(page.locator('.post-flags').getByText('Pinned', { exact: true })).toBeVisible();
  await act(page, 'Pin in community', `Pin in !${world.community.handle}`, 'Pin');
  await act(page, 'Unpin from Home', 'Unpin from Home', 'Unpin');
  await expect(page.locator('.post-flags').getByText('Pinned', { exact: true })).toBeVisible();
  await leads(page, `/c/${world.community.handle}?sort=old`);

  // Home no longer leads with it, and a community pin is not Home's: wherever the row is there, it has no badge.
  await gotoHydrated(page, '/?sort=new');
  await expect(rows(page).first()).not.toHaveAttribute('data-post', world.posts.author);
  await expect(pinnedRow(page).getByText('[pinned]', { exact: true })).toHaveCount(0);

  await gotoHydrated(page, post());
  await act(page, 'Unpin from community', `Unpin from !${world.community.handle}`, 'Unpin');
  await expect(page.locator('.post-flags').getByText('Pinned', { exact: true })).toHaveCount(0);
});
