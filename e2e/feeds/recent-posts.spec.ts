import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Page, type Request } from '@playwright/test';
import { expectAccessible, landed, signIn, signOut } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// Recent posts in the feeds' rail (routes/index/-feed/recent-tile.tsx, shell/recent-posts.ts): the posts this
// browser opened, kept in the browser alone and read fresh from the server, newest first; in the info panel
// too; cleared on sign-out and never shown to another account; absent without scripts. The steps share the
// seeded posts (packages/core/src/testing/seed-recent.ts), so they run in order.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

type Seed = {
  password: string;
  people: [string, string];
  suffix: string;
  community: string;
  posts: string[];
  comment: string;
  /** Two remote posts: one whose community's name and host fit the tile each but not together, one whose host is too long for it. */
  far: [string, string];
  handles: [string, string];
  /** The first remote post's author, as long as its community. */
  author: string;
};

const run = (...args: string[]) =>
  execFileSync('node', ['packages/core/src/testing/seed-recent.ts', ...args], {
    cwd: join(import.meta.dirname, '../..'),
    encoding: 'utf8',
  });
let seed: Seed;
test.beforeAll(() => {
  seed = JSON.parse(run()) as Seed;
});

const title = (n: number) => `Recent ${seed.suffix} ${n + 1}`;
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('pb-recent-posts'));
const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' });
const rail = (page: Page) => page.getByRole('complementary', { name: 'About this feed' });
const tileIn = (scope: ReturnType<Page['getByRole']>) => scope.getByRole('region', { name: 'Recent posts' });
/** The tile's rows; each opens its post through its one link, named by the title. */
const rows = (scope: ReturnType<Page['getByRole']>) => tileIn(scope).getByRole('listitem');

/** Opens post `n` and waits until the page has recorded it. */
async function open(page: Page, n: number) {
  await gotoHydrated(page, `/post/${seed.posts[n]}`);
  await expect.poll(async () => (await stored(page)) ?? '').toContain(seed.posts[n]!);
}

/** The tile's reads from now on: requests that carry one of the seeded posts' ids in their body. */
function reads(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/_serverFn/') && seed.posts.some((id) => (request.postData() ?? '').includes(id)))
      seen.push(request);
  });
  return seen;
}

async function signedIn(page: Page, name: string) {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${name}`, seed.password);
  await landed(page, '/');
}

test('posts opened show newest first on every feed, with fresh counts; a feed link only hovered records nothing', async ({ page }) => {
  const seen = reads(page);
  await gotoHydrated(page, '/');
  await expect(rail(page).getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(tileIn(rail(page))).toHaveCount(0);
  // The community's own page lists the seeded posts whatever other specs add to Home meanwhile.
  await gotoHydrated(page, `/c/${seed.community}`);

  // The router fetches a hovered post's page ahead; that is not opening it.
  // A hover just after a scroll fetches nothing (shell/client-links.ts), so the link is brought into view first.
  const link = page.getByRole('main').getByRole('link', { name: title(0), exact: true });
  await link.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const fetched = page.waitForResponse((response) => new URL(response.url()).pathname.startsWith('/_serverFn/'));
  await link.hover();
  await fetched;
  expect(await stored(page)).toBeNull();
  expect(seen).toEqual([]);

  await open(page, 0);
  await open(page, 1);
  // Kept under other specs' top posts, so their Top order stays theirs.
  run('score', seed.posts[0]!, '77');
  seen.length = 0;
  for (const path of ['/', '/local']) {
    await gotoHydrated(page, path);
    await expect(rows(rail(page))).toHaveText([title(1), title(0)].map((name) => new RegExp(name)));
    await expect(rows(rail(page)).nth(1)).toContainText('77 points');
    await expect(rows(rail(page)).nth(1)).toContainText('2 comments');
    await expect(rows(rail(page)).nth(0).getByRole('link')).toHaveAccessibleName(title(1));
  }
  // One read per feed page, sent in a body: no post id in any address.
  expect(seen).toHaveLength(2);
  for (const request of seen) {
    expect(request.method()).toBe('POST');
    for (const id of seed.posts) expect(request.url()).not.toContain(id);
  }
});

test('five rows, then Show more for the rest and Show fewer to fold them', async ({ page }) => {
  for (let n = 0; n < 7; n += 1) await open(page, n);
  await gotoHydrated(page, '/');
  const tile = tileIn(rail(page));
  await expect(rows(rail(page))).toHaveCount(5);
  await expect(rows(rail(page)).first().getByRole('link')).toHaveAccessibleName(title(6));
  const more = tile.getByRole('button', { name: 'Show more' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(rows(rail(page))).toHaveCount(7);
  const fewer = tile.getByRole('button', { name: 'Show fewer' });
  await expect(fewer).toHaveAttribute('aria-expanded', 'true');
  await expectAccessible(page);
  await fewer.click();
  await expect(rows(rail(page))).toHaveCount(5);

  // Opened from the tile and back, all in the page: the post comes first, its score as it is now.
  await rows(rail(page))
    .filter({ hasText: title(2) })
    .click();
  await page.waitForURL(`**/post/${seed.posts[2]}`);
  await expect.poll(async () => JSON.parse((await stored(page)) ?? '{}').posts?.[0]?.id).toBe(seed.posts[2]);
  run('score', seed.posts[2]!, '66');
  await page.goBack();
  await page.waitForURL((url) => url.pathname === '/' && url.search === '');
  await expect(rows(rail(page)).first().getByRole('link')).toHaveAccessibleName(title(2));
  await expect(rows(rail(page)).first()).toContainText('66 points');
});

test('the tile’s read leaves the feed kept: a post opened from it and Back draws the feed with no request', async ({ page }) => {
  await open(page, 0);
  const tileReads = reads(page);
  // Home reached in the page: a feed drawn by the first document is not one the router keeps (reads.ts keptHolds).
  await gotoHydrated(page, '/local');
  // Its own read done first: one still on its way when Home's tile mounts is not asked again (recent-rows.ts).
  await expect(rows(rail(page))).toHaveCount(1);
  expect(tileReads).toHaveLength(1);
  await sidebar(page).getByRole('link', { name: 'Home', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(rows(rail(page))).toHaveCount(1);
  await expect.poll(() => tileReads.length).toBe(2);
  // Every other data request from here: the post page's, and none for the feed on the way back.
  const others: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/_serverFn/') && !tileReads.includes(request)) others.push(request.url());
  });
  await rows(rail(page))
    .getByRole('link', { name: title(0) })
    .click();
  await page.waitForURL(`**/post/${seed.posts[0]}`);
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: title(0) })).toBeVisible();
  others.length = 0;
  await page.goBack();
  await page.waitForURL((url) => url.pathname === '/' && url.search === '');
  await expect(page.getByRole('main').getByRole('article').first()).toBeVisible();
  await expect(page.locator('#pb-main main[aria-busy="true"]')).toHaveCount(0);
  await expect.poll(() => tileReads.length).toBe(3);
  await page.waitForTimeout(500);
  expect(others).toEqual([]);
});

test('a comment’s own page records its post too', async ({ page }) => {
  await gotoHydrated(page, `/post/${seed.posts[0]}/comments/${seed.comment}`);
  await expect.poll(async () => (await stored(page)) ?? '').toContain(seed.posts[0]!);
  await gotoHydrated(page, '/');
  await expect(rows(rail(page))).toHaveText([new RegExp(title(0))]);
});

test('the info panel shows the same tile without asking again, and its Clear empties it there and in the rail, keeping focus', async ({
  page,
}) => {
  await open(page, 0);
  await open(page, 2);
  await page.setViewportSize({ width: 1000, height: 800 });
  const seen = reads(page);
  await gotoHydrated(page, '/');
  await expect.poll(() => seen.length).toBe(1);
  await page.getByRole('button', { name: 'About this feed', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'About this feed', exact: true });
  await expect(rows(panel)).toHaveText([new RegExp(title(2)), new RegExp(title(0))]);
  expect(seen).toHaveLength(1);
  await tileIn(panel).getByRole('button', { name: 'Clear' }).focus();
  await page.keyboard.press('Enter');
  await expect(tileIn(panel)).toHaveCount(0);
  expect(await stored(page)).toBeNull();
  // Focus stays in the panel, on the control before the tile, and Escape still gives it back to the info button.
  await expect(panel.getByRole('link', { name: 'Browse communities' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'About this feed', exact: true })).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(rail(page).getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(tileIn(rail(page))).toHaveCount(0);

  // In the rail, Clear hands focus to the feed tile's Browse communities.
  await open(page, 3);
  await gotoHydrated(page, '/');
  await tileIn(rail(page)).getByRole('button', { name: 'Clear' }).focus();
  await page.keyboard.press('Enter');
  await expect(tileIn(rail(page))).toHaveCount(0);
  await expect(rail(page).getByRole('link', { name: 'Browse communities' })).toBeFocused();
});

test('signing out clears the list, and another account in the same browser never sees one', async ({ page }) => {
  const [first, second] = seed.people;
  await signedIn(page, first);
  await open(page, 3);
  await gotoHydrated(page, '/');
  await expect(rows(rail(page))).toHaveText([new RegExp(title(3))]);
  const firsts = await stored(page);

  await signOut(page);
  await landed(page, '/');
  await expect.poll(() => stored(page)).toBeNull();
  await expect(tileIn(rail(page))).toHaveCount(0);

  // A list left behind by the first account (a sign-out in a tab that did not load again) is not the second's.
  await signedIn(page, second);
  await page.evaluate((list) => localStorage.setItem('pb-recent-posts', list!), firsts);
  await gotoHydrated(page, '/');
  await expect(rail(page).getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(tileIn(rail(page))).toHaveCount(0);
  await expect.poll(() => stored(page)).toBeNull();
});

test('a post removed since it was opened drops out of the tile and of the list', async ({ page }) => {
  await open(page, 4);
  await open(page, 5);
  await open(page, 6);
  run('remove', seed.posts[5]!);
  await gotoHydrated(page, '/');
  await expect(rows(rail(page))).toHaveText([new RegExp(title(6)), new RegExp(title(4))]);
  await expect.poll(async () => (await stored(page)) ?? '').not.toContain(seed.posts[5]!);
  expect(await stored(page)).toContain(seed.posts[4]!);
});

/** Where a tile row's meta line draws its parts: each part's line boxes, and whether it is cut. */
const metaLayout = (row: ReturnType<Page['getByRole']>) =>
  row.evaluate((item) => {
    const meta = item.querySelector('.pb-recent__meta')!;
    const box = meta.getBoundingClientRect();
    const part = (selector: string) => {
      const element = meta.querySelector(selector)!;
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
      const rect = element.getBoundingClientRect();
      return {
        // The middle of its box, to the nearest 2px: the line's items are centred on it.
        middle: Math.round((rect.top + rect.height / 2) / 2) * 2,
        lines: lines.size,
        cut: element.scrollWidth > element.clientWidth + 1,
        inside: rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5,
        text: element.textContent,
      };
    };
    return {
      avatar: part('.muxui-avatar'),
      name: part('.pb-handle__name'),
      host: part('.pb-handle__host'),
      when: part('.pb-recent__when'),
    };
  });

test('a long handle breaks at its @ in the tile, each part on one line, a host too long cut and still whole when read or hovered', async ({
  page,
}) => {
  await open(page, 0);
  for (const n of [0, 1] as const) {
    await gotoHydrated(page, `/post/${seed.far[n]}`);
    await expect.poll(async () => (await stored(page)) ?? '').toContain(seed.far[n]);
  }
  await gotoHydrated(page, '/');
  const row = (name: string) => rows(rail(page)).filter({ hasText: name });
  const [fits, tooLong] = [`!${seed.handles[0]}`, `!${seed.handles[1]}`];

  // A short handle keeps its age on its line.
  const [shortName, shortWhen] = await Promise.all(
    ['.pb-handle__name', '.pb-recent__when'].map((part) => row(title(0)).locator(part).boundingBox()),
  );
  expect(Math.abs(shortName!.y + shortName!.height / 2 - (shortWhen!.y + shortWhen!.height / 2))).toBeLessThan(2);

  // The name beside the avatar, the host and the age on the next line; neither part broken or cut.
  const split = await metaLayout(row(`${seed.suffix} 8`));
  expect(split.name.text + split.host.text).toBe(fits);
  expect(split.name.middle).toBe(split.avatar.middle);
  expect(split.host.middle).toBeGreaterThan(split.name.middle);
  expect(split.when.middle).toBe(split.host.middle);
  for (const part of [split.name, split.host]) expect(part).toMatchObject({ lines: 1, cut: false, inside: true });

  // A host wider than the tile is cut inside it, its whole text kept, and the age stays on its line.
  const cut = await metaLayout(row(`${seed.suffix} 9`));
  expect(cut.name.text + cut.host.text).toBe(tooLong);
  expect(cut.host).toMatchObject({ lines: 1, cut: true, inside: true });
  expect(cut.when).toMatchObject({ middle: cut.host.middle, inside: true });

  // The whole handle on a hover anywhere on the row, and read once, whole, in the link's description (the name and
  // the host, inline blocks here, are read as two words).
  const link = row(`${seed.suffix} 9`).getByRole('link');
  await expect(link).toHaveAttribute('title', tooLong);
  await expect(link).toHaveAccessibleName(title(8));
  const [name, host] = [cut.name.text, cut.host.text].map((part) => part!.replaceAll('.', '\\.'));
  await expect(link).toHaveAccessibleDescription(new RegExp(`^${name} ?${host} (?!.*${host})`));
  await expectAccessible(page);
});

test('a long handle in a narrow feed row breaks at its @, the host whole on the next line', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await gotoHydrated(page, `/c/${seed.handles[0]}`);
  const handle = page
    .getByRole('main')
    .locator('article', { has: page.locator(`a[href="/post/${seed.far[0]}"]`) })
    .locator('.pb-post__by .pb-handle');
  await expect(handle).toHaveText(`@${seed.author}`);
  const drawn = await handle.evaluate((element) => {
    const lines = (selector: string) => {
      const range = document.createRange();
      range.selectNodeContents(element.querySelector(selector)!);
      return [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top));
    };
    const [name, host] = [lines('.pb-handle__name'), lines('.pb-handle__host')];
    return { nameLines: new Set(name).size, hostLines: new Set(host).size, hostBelow: Math.min(...host) > Math.max(...name) };
  });
  expect(drawn).toEqual({ nameLines: 1, hostLines: 1, hostBelow: true });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  test('there is no tile', async ({ page }) => {
    await page.goto('/');
    await expect(rail(page).getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect(page.getByText('Recent posts')).toHaveCount(0);
  });
});
