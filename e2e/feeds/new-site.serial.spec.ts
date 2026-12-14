import { expect, test, type Page } from '@playwright/test';
import { localInstance } from '../../packages/core/src/db/local-instance.ts';
import { closePools } from '../../packages/core/src/db/pools.ts';
import { db } from '../../packages/core/src/db/read.ts';
import { writer } from '../../packages/core/src/db/write.ts';
import { PASSWORD, seedAccount } from '../../packages/core/src/testing/seed-a.ts';
import { seedFeedPost } from '../../packages/core/src/testing/seed-c1.ts';
import { seedActor } from '../../packages/core/src/testing/seed.ts';
import { landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The empty feeds' ways on, as links drawn as buttons: an empty Subscribed feed's Browse communities and
// See what is on Home, and an empty Local on a server with no local posts yet, which points to Home. A
// Local that is empty only for its window (Top of the day) keeps the plain line. It hides every local
// post while it runs, which every feed reads, so it is a serial spec, and it puts them back after.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database to hide the local posts (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

const suffix = Math.random().toString(36).slice(2, 8);
/** The local posts this spec took out of the feeds, put back after; and the one it adds, taken out after. */
let hidden: string[] = [];
let added: string[] = [];

/** Stamps or clears removed_at on posts by id (the ids come from the database, so they are uuids). */
const setRemoved = (ids: string[], removed: boolean) =>
  ids.length > 0 &&
  writer().execute(`update posts set removed_at = ${removed ? 'now()' : 'null'} where id = any('{${ids.join(',')}}'::uuid[])`);

test.beforeAll(async () => {
  const rows = await writer().execute<{ id: string }>(`
    update posts set removed_at = now()
    where removed_at is null and deleted_at is null
      and community_id in (select id from actors where kind = 'Group' and local)
    returning id`);
  hidden = rows.map(({ id }) => id);
});
test.afterAll(async () => {
  await setRemoved(hidden, false);
  await setRemoved(added, true);
  await closePools();
});

/** The empty state's way to Home, as the page draws it. */
const toHome = (page: Page) => page.locator('.pb-empty-state').getByRole('link', { name: 'See what is on Home' });

test('with no local posts, Local points to Home with a button link, in every sort and window', async ({ page }) => {
  for (const path of ['/local', '/local?sort=new', '/local?sort=top&period=day']) {
    await gotoHydrated(page, path);
    await expect(page.locator('.pb-empty-state')).toContainText(
      'No one on this server has posted yet. Posts from other servers are on Home.',
    );
    await expect(toHome(page)).toHaveAttribute('href', '/');
    await expect(toHome(page)).toHaveClass(/muxui-button/);
    await expect(toHome(page)).toHaveAttribute('data-muxui-variant', 'neutral');
  }
});

test('an empty Subscribed feed offers Browse communities and See what is on Home as button links', async ({ page }) => {
  const person = await seedAccount(`newsite_${suffix}`);
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${person.name}`, PASSWORD);
  await landed(page, '/');
  await gotoHydrated(page, '/subscribed');
  const empty = page.locator('.pb-empty-state');
  await expect(empty.getByRole('heading', { name: 'Your Subscribed feed is empty' })).toBeVisible();
  const browse = empty.getByRole('link', { name: 'Browse communities' });
  await expect(browse).toHaveClass(/muxui-button/);
  await expect(browse).toHaveAttribute('data-muxui-variant', 'primary');
  await expect(toHome(page)).toHaveAttribute('data-muxui-variant', 'neutral');
  await expect(toHome(page)).toHaveAttribute('href', '/');
});

test('with a local post older than the day, Top of the day on Local is empty without the way to Home', async ({ page }) => {
  const instance = await localInstance(db());
  const local = { id: instance.id, domain: new URL(instance.origin).host, local: true };
  const community = await seedActor(local, 'Group', `newsite_group_${suffix}`);
  const author = await seedActor(local, 'Person', `newsite_author_${suffix}`);
  const post = await seedFeedPost(local, community, author, { title: `Older local ${suffix}`, ago: 3 * 24 * 3_600_000 });
  added = [post.id];
  await gotoHydrated(page, '/local?sort=top&period=day');
  await expect(page.locator('.pb-empty-state')).toContainText('New posts show up as people write them and as other servers send them.');
  await expect(toHome(page)).toHaveCount(0);
  await gotoHydrated(page, '/local');
  await expect(page.locator('.feed-list')).toContainText(`Older local ${suffix}`);
});
