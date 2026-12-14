import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Page, type Request } from '@playwright/test';
import { expectAccessible, landed, signIn } from '../auth/support.ts';
import { gotoHydrated, recordConsole } from '../support/route-marker.ts';

// Lane C1 end to end, on the built server and the lane database: the four feeds hydrate and
// pass axe, the header's Sort and View menus, the next batch loading by itself (and the next page
// as a link without JavaScript), the place kept for Back, Retry and Skip past the posts, Share and
// Copy link, the sensitive-content gate in the feed, and a remote picture never reaching the page
// as it is. The steps share seeded posts, so they run in order.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

type Seed = {
  password: string;
  suffix: string;
  viewer: { name: string };
  undeclared: { name: string };
  communities: { local: string; remote: string };
  posts: Record<string, string>;
};

/** Remote names as other servers send them (e2e/feeds/seed-names.ts). */
type Names = {
  long: { id: string; title: string; host: string; community: string; author: string };
  title: { id: string; domain: string };
  hostile: { id: string; title: string; host: string; author: string };
};

let seed: Seed;
let names: Names;
test.beforeAll(() => {
  const run = (script: string, ...args: string[]) =>
    execFileSync('node', [script, ...args], { cwd: join(import.meta.dirname, '../..'), encoding: 'utf8' });
  seed = JSON.parse(run('packages/core/src/testing/seed-c1.ts', 'e2e')) as Seed;
  names = JSON.parse(run('e2e/feeds/seed-names.ts')) as Names;
});

/** Requests that cast a vote on the post `id` (castVoteFn is a POST to a server function). */
const isVoteOn = (id: string) => (request: Request) =>
  request.method() === 'POST' && request.url().includes('/_serverFn/') && (request.postData() ?? '').includes(id);

async function signedIn(page: Page, name: string) {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${name}`, seed.password);
  await landed(page, '/');
}

/** The card titles on the page, in order. */
const titles = (page: Page) => page.locator('.feed-list .pb-post__title a').allTextContents();
/** The posts' addresses: titles repeat across runs on a lane database, so a page-overlap check compares these. */
const postLinks = (page: Page) =>
  page.locator('.feed-list .pb-post__title a').evaluateAll((links) => links.map((link) => link.getAttribute('href')));

/**
 * Opens the header's Sort menu and picks `sort`; Top takes a period from its submenu. Mux names a menu
 * by its trigger ("Sort: Hot") and a submenu by its item, so the items are found by their own names.
 */
async function sortBy(page: Page, sort: 'Hot' | 'New' | 'Old' | 'Top', period?: string) {
  await page.getByRole('button', { name: /^Sort: / }).click();
  if (sort !== 'Top') return page.getByRole('menuitem', { name: sort, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Top', exact: true }).hover();
  await page.getByRole('menuitem', { name: period, exact: true }).click();
}

/** Opens the header's View menu and picks a density; `saved` waits until the choice is in the cookie. */
async function view(page: Page, density: 'Card' | 'Classic' | 'Compact', { saved = false } = {}) {
  const stored =
    saved && page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/_serverFn/'));
  await page.getByRole('button', { name: /^View: / }).click();
  await page.getByRole('menuitem', { name: density, exact: true }).click();
  await stored;
}

/** Scrolls to the end of the list until `count` rows are there. */
async function loadUntil(page: Page, count: number) {
  await expect(async () => {
    await page.locator('.feed-list > li').last().scrollIntoViewIfNeeded();
    expect(await page.locator('.feed-list > li').count()).toBeGreaterThanOrEqual(count);
  }).toPass({ timeout: 20_000 });
}

/** The server-rendered HTML of `path` for this page's session, before any script runs. */
async function html(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: 'commit' });
  if (!response) throw new Error('no response');
  return response.text();
}

test.describe('anyone', () => {
  for (const path of ['/', '/subscribed', '/local', '/moderating']) {
    test(`${path} hydrates, names its feed and has no axe violations`, async ({ page }) => {
      const log = recordConsole(page);
      await gotoHydrated(page, path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        { '/': 'Home', '/subscribed': 'Subscribed', '/local': 'Local', '/moderating': 'Moderating' }[path]!,
      );
      await expect(page.getByRole('button', { name: /^View: / })).toBeEnabled();
      await expect(page.getByRole('button', { name: 'Sort: Hot' })).toBeEnabled();
      await expectAccessible(page);
      expect(log.hydrationProblems()).toEqual([]);
    });
  }

  for (const [path, heading] of [
    ['/subscribed', 'Sign in to see your Subscribed feed'],
    ['/moderating', 'Sign in to see your moderating feed'],
  ] as const)
    test(`a signed-out visitor to ${path} is asked to sign in, and sees no posts`, async ({ page }) => {
      await gotoHydrated(page, path);
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await expect(page.locator('#pb-main').getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        `/auth/sign-in?redirect=${encodeURIComponent(path)}`,
      );
      await expect(page.locator('.feed-list')).toHaveCount(0);
    });

  test('All and Popular are gone: their old addresses redirect to Home for good, the sort and period kept', async ({ page, request }) => {
    for (const [from, to] of [
      ['/all', '/'],
      ['/all?sort=top&period=week', '/?sort=top&period=week'],
      ['/popular', '/'],
      ['/popular?sort=old', '/?sort=old'],
    ] as const) {
      const response = await request.get(from, { maxRedirects: 0 });
      expect(response.status(), from).toBe(301);
      expect(new URL(response.headers().location!, 'http://x').href.slice('http://x'.length), from).toBe(to);
    }
    // A link to the old address in the app lands on Home, too.
    await gotoHydrated(page, '/popular?sort=old');
    await expect(page).toHaveURL(/\/\?sort=old$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Home');
  });

  test('the Sort menu sorts: New, Old and Top with its period, and an unknown sort falls back', async ({ page }) => {
    await gotoHydrated(page, '/');
    await page.getByRole('button', { name: 'Sort: Hot' }).click();
    await expect(page.getByRole('menuitem', { name: 'Hot' })).toHaveAccessibleDescription('current');
    await page.keyboard.press('Escape');
    await sortBy(page, 'Top', 'Day');
    await page.waitForURL('**/?sort=top');
    await expect(page.getByRole('button', { name: 'Sort: Top, Day' })).toContainText('Top Day');
    // The period is in Top's submenu: the top of the week is the best scored post first.
    await sortBy(page, 'Top', 'Week');
    await page.waitForURL('**/?sort=top&period=week');
    await expect.poll(async () => (await titles(page))[0]).toBe(`Picture ${seed.suffix}`);
    await sortBy(page, 'New');
    await page.waitForURL('**/?sort=new');
    await expect(page.getByRole('button', { name: 'Sort: New' })).toBeVisible();
    await gotoHydrated(page, '/?sort=bogus&period=nonsense');
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
    await expect(page.getByRole('button', { name: 'Sort: Hot' })).toBeVisible();
  });

  test('the View menu changes the rows and the choice is kept', async ({ page }) => {
    await gotoHydrated(page, '/?sort=top');
    const first = page.locator('.feed-list article').first();
    // The community's and the poster's avatars lead their handles, inside their own links, in every view.
    const avatars = () =>
      page.locator('.feed-list article').first().locator('.pb-post__community, .pb-post__author').locator('.pb-post__avatar');
    const avatar = async () => {
      await expect(avatars()).toHaveCount(2);
      for (const each of await avatars().all()) await expect(each).toBeVisible();
    };
    await expect(first).toHaveAttribute('data-density', 'classic');
    await expect(page.getByRole('button', { name: 'View: Classic' })).toBeVisible();
    await view(page, 'Compact', { saved: true });
    await expect(first).toHaveAttribute('data-density', 'compact');
    await avatar();
    // Reloaded, the menu opens only once the page has hydrated: until then its trigger is disabled.
    await page.reload();
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await expect(page.locator('.feed-list article').first()).toHaveAttribute('data-density', 'compact');
    // A second selection persists as well, not only the first.
    await view(page, 'Card');
    await expect(page.locator('.feed-list article').first()).toHaveAttribute('data-density', 'card');
    await avatar();
    await view(page, 'Classic', { saved: true });
    await expect(page.locator('.feed-list article').first()).toHaveAttribute('data-density', 'classic');
    await avatar();
    await page.reload();
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await expect(page.locator('.feed-list article').first()).toHaveAttribute('data-density', 'classic');
    await page.getByRole('button', { name: 'View: Classic' }).click();
    await expect(page.getByRole('menuitem', { name: 'Classic' })).toHaveAccessibleDescription('current');
  });

  test('each post is named by its title, and so is its vote group', async ({ page }) => {
    await gotoHydrated(page, '/?sort=top');
    const title = `Picture ${seed.suffix}`;
    const card = page.getByRole('article', { name: title });
    await expect(card).toHaveCount(1);
    await expect(card.getByRole('group', { name: `Vote on ${title}`, exact: true })).toBeVisible();
    // Every vote group on the page has its own name.
    const groups = await page
      .locator('.feed-list article [role="group"]')
      .evaluateAll((all) => all.map((group) => group.getAttribute('aria-label')));
    expect(new Set(groups).size).toBe(groups.length);
  });

  test('a sensitive post is not in the signed-out HTML, and a remote picture is never sent as its own URL', async ({ page }) => {
    const text = await html(page, '/?sort=top');
    expect(text).not.toContain(`Sensitive ${seed.suffix}`);
    expect(text).toContain(`Picture ${seed.suffix}`);
    // The card shows the link's domain as text, but the picture's URL (the thumbnail's and the image post's own link) is never in the page.
    expect(text).not.toContain(`images.example.test/${seed.suffix}.png`);
    expect(text).not.toMatch(/<img[^>]*images\.example\.test/);
    // Cutting the address to its host keeps what the card draws from it: the image mark and the domain.
    const card = page.locator('.feed-list article', { hasText: `Picture ${seed.suffix}` });
    await expect(card).toHaveAttribute('data-kind', 'image');
    await expect(card.locator('.pb-post__domain')).toHaveText('(images.example.test)');
  });

  /**
   * Every line box of the post's handles and domain, with the box of the element that would clip
   * it: the nearest ancestor that hides overflow, or the post when none does.
   */
  const identityLayout = (card: ReturnType<Page['locator']>) =>
    card.evaluate((article) => {
      const clipOf = (element: Element) => {
        for (let node = element.parentElement; node && node !== article; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.overflowX !== 'visible' || style.overflowY !== 'visible') return node;
        }
        return article;
      };
      const pieces = [...article.querySelectorAll('.pb-handle__name, .pb-handle__host, .pb-post__domain, .pb-link-preview__domain')];
      const outside = pieces.flatMap((piece) => {
        const range = document.createRange();
        range.selectNodeContents(piece);
        const clip = clipOf(piece).getBoundingClientRect();
        return [...range.getClientRects()]
          .filter((line) => line.width > 0)
          .filter(
            (line) =>
              line.left < clip.left - 0.5 || line.right > clip.right + 0.5 || line.top < clip.top - 0.5 || line.bottom > clip.bottom + 0.5,
          )
          .map(() => `${piece.className}: ${piece.textContent}`);
      });
      return {
        pageScrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        cardOverflows: article.scrollWidth > article.clientWidth,
        outside,
      };
    });

  test('a long remote community, author and host show in full inside the card, in every density, at 320px and 1280px', async ({
    page,
    context,
    baseURL,
  }) => {
    const { long } = names;
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const density of ['card', 'classic', 'compact']) {
        await context.addCookies([{ name: 'peblish_prefs', value: `density=${density}&scheme=system`, url: baseURL! }]);
        await gotoHydrated(page, '/?sort=new');
        const card = page.locator('.feed-list article', { has: page.locator(`a[href="/post/${long.id}"]`) }).first();
        await expect(card).toHaveAttribute('data-density', density);
        const label = `${density} at ${width}px`;
        // The whole identity is there and drawn: prefix, name and host, with the host separate.
        const community = card.locator('.pb-post__community .pb-handle');
        await expect(community, label).toHaveText(`!${long.community}@${long.host}`);
        await expect(community.locator('.pb-handle__host'), label).toBeVisible();
        const author = card.locator('.pb-post__by .pb-handle');
        await expect(author, label).toHaveText(`@${long.author}@${long.host}`);
        await expect(author.locator('.pb-handle__host'), label).toBeVisible();
        // Card says where a link goes in its link line; Classic and Compact after the title.
        await expect(card.locator(density === 'card' ? '.pb-link-preview__domain' : '.pb-post__domain'), label).toHaveText(
          density === 'card' ? long.host : `(${long.host})`,
        );
        expect(await identityLayout(card), label).toEqual({ pageScrolls: false, cardOverflows: false, outside: [] });
      }
    }
  });

  test('a long title on a link post is cut short in Compact, never its domain, and wraps whole in Classic', async ({
    page,
    context,
    baseURL,
  }) => {
    const { title } = names;
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const density of ['compact', 'classic']) {
        await context.addCookies([{ name: 'peblish_prefs', value: `density=${density}&scheme=system`, url: baseURL! }]);
        await gotoHydrated(page, '/?sort=new');
        const card = page.locator('.feed-list article', { has: page.locator(`a[href="/post/${title.id}"]`) }).first();
        await expect(card).toHaveAttribute('data-density', density);
        await expect(card.locator('.pb-post__domain')).toHaveText(`(${title.domain})`);
        const layout = await card.evaluate((article) => {
          const title = article.querySelector('.pb-post__title')!;
          const link = title.querySelector('a')!;
          const domain = title.querySelector('.pb-post__domain')!.getBoundingClientRect();
          const box = title.getBoundingClientRect();
          return {
            titleCut: link.scrollWidth > link.clientWidth + 1,
            oneLine: box.height < 2 * parseFloat(getComputedStyle(link).lineHeight) - 1,
            domainShown:
              domain.width > 0 &&
              domain.left >= box.left - 0.5 &&
              domain.right <= box.right + 0.5 &&
              domain.top >= box.top - 0.5 &&
              domain.bottom <= box.bottom + 0.5,
          };
        });
        expect(layout, `${density} at ${width}px`).toEqual(
          density === 'compact'
            ? { titleCut: true, oneLine: true, domainShown: true }
            : { titleCut: false, oneLine: false, domainShown: true },
        );
      }
    }
  });

  test('a remote title with a right-to-left override is isolated and drawn without it, in the feed and on its page', async ({ page }) => {
    const { hostile } = names;
    const controls = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g;
    const plain = hostile.title.replace(controls, '');
    await gotoHydrated(page, '/?sort=new');
    const title = page.locator(`.pb-post__title a[href="/post/${hostile.id}"]`).first();
    await expect(title.locator('bdi')).toHaveText(plain);
    expect(await title.textContent()).not.toMatch(controls);
    await gotoHydrated(page, `/post/${hostile.id}`);
    const heading = page.getByRole('heading', { level: 1, name: plain });
    await expect(heading.locator('bdi')).toHaveText(plain);
    expect(await heading.textContent()).not.toMatch(controls);
  });

  test('a directional override in a remote username cannot move or reverse the host', async ({ page }) => {
    const { hostile } = names;
    await gotoHydrated(page, '/?sort=new');
    const handle = page
      .locator('.feed-list article', { has: page.locator(`a[href="/post/${hostile.id}"]`) })
      .first()
      .locator('.pb-post__by .pb-handle');
    const host = handle.locator('.pb-handle__host');
    await expect(host).toHaveText(`@${hostile.host}`);
    const drawn = await handle.evaluate((element) => {
      const name = element.querySelector('.pb-handle__name')!;
      const host = element.querySelector('.pb-handle__host')!;
      const text = host.firstChild!;
      const char = (index: number) => {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + 1);
        return range.getBoundingClientRect();
      };
      const last = text.textContent!.length - 1;
      return {
        // The name's text shows no control character: each is a replacement mark.
        nameHasControls: /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/.test(name.textContent!),
        // The host starts where the name ends, on the same line, and reads left to right.
        hostAfterName: host.getBoundingClientRect().left >= name.getBoundingClientRect().right - 0.5,
        hostLeftToRight: char(0).left < char(1).left && char(1).left < char(last).left,
      };
    });
    expect(drawn).toEqual({ nameHasControls: false, hostAfterName: true, hostLeftToRight: true });
  });
});

test.describe('a German browser', () => {
  test.use({ locale: 'de-DE' });

  test('the header speaks German, with no axe violations', async ({ page }) => {
    await gotoHydrated(page, '/?sort=top');
    await page.getByRole('button', { name: 'Sortierung: Top, Tag' }).click();
    await page.getByRole('menuitem', { name: 'Top', exact: true }).hover();
    await expect(page.getByRole('menuitem', { name: 'Woche' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // Mux UI's Motion 15 fades the menu out where document.getAnimations() does not see it: wait until it has gone.
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expectAccessible(page);
  });

  test('each post and its vote group are named by the title, in German', async ({ page }) => {
    await gotoHydrated(page, '/?sort=top');
    const title = `Picture ${seed.suffix}`;
    const card = page.getByRole('article', { name: title });
    await expect(card.getByRole('group', { name: `Über „${title}“ abstimmen`, exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Hochstimmen' })).toBeVisible();
  });
});

test.describe('a viewer', () => {
  test('Subscribed is what they follow and nothing else, with their own lists in the sidebar', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    // Home is the front page signed in, too; Subscribed is the sidebar's next link.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Home');
    const side = page.getByRole('complementary', { name: 'Sidebar' });
    const feeds = await side.locator('a[href="/"], a[href="/subscribed"]').allTextContents();
    expect(feeds.map((name) => name.trim())).toEqual(['Home', 'Subscribed']);
    await side.getByRole('link', { name: 'Subscribed' }).click();
    await page.waitForURL((url) => url.pathname === '/subscribed');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Subscribed');
    const list = await titles(page);
    // Hot puts the best scored and newest first.
    expect(list[0]).toBe(`Picture ${seed.suffix}`);
    expect(list.some((title) => title.startsWith('Other ') || title.startsWith('Local '))).toBe(false);
    await expect(side.getByRole('link', { name: 'Moderating' })).toBeVisible();
    // The communities they follow, local or remote, by name under Communities.
    await expect(
      side.locator('.muxui-sidebar__section', { hasText: 'Communities' }).getByRole('link', { name: seed.communities.remote, exact: true }),
    ).toBeVisible();
    await expectAccessible(page);
  });

  test('Moderating is the posts of the communities they moderate', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/moderating?sort=new');
    expect(await titles(page)).toEqual([`Local ${seed.suffix}`]);
  });

  test('the next batches load by themselves, in order, and say so; a cursor address starts there', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const first = await titles(page);
    expect(first).toHaveLength(20);
    expect(first.slice(0, 2)).toEqual([`Picture ${seed.suffix}`, `Followed ${seed.suffix} 01`]);
    // With scripts the next page is no link: the list loads it near its end.
    await expect(page.getByRole('link', { name: 'Next page' })).toHaveCount(0);
    // Every message the list's status says, in order (it is emptied while a batch loads).
    await page.locator('.feed-posts > [role="status"]').evaluate((status) => {
      const said: string[] = [];
      Object.assign(window, { said });
      new MutationObserver(() => status.textContent && said.push(status.textContent)).observe(status, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
    await loadUntil(page, 46);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said))
      .toEqual(['20 more posts loaded.', '6 more posts loaded. That is everything for now.']);
    const all = await titles(page);
    expect(all.slice(0, 20)).toEqual(first);
    expect(all[20]).toBe(`Followed ${seed.suffix} 20`);
    expect(all.at(-1)).toBe(`Followed ${seed.suffix} 45`);
    expect(new Set(await postLinks(page)).size).toBe(46);
    await expect(page.locator('.pb-feed-end')).toHaveText('That is everything for now.');
    // An address with a cursor (a link from a page without scripts) starts at that page, with the way back to the first.
    const cursor = await page.evaluate(async () => {
      const response = await fetch('/subscribed?sort=new', { headers: { accept: 'text/html' } });
      return /cursor=([^"&]+)/.exec(await response.text())?.[1] ?? null;
    });
    expect(cursor).not.toBeNull();
    await gotoHydrated(page, `/subscribed?sort=new&cursor=${cursor}`);
    expect((await titles(page))[0]).toBe(`Followed ${seed.suffix} 20`);
    await page.getByRole('link', { name: 'Back to the first page' }).click();
    await page.waitForURL('**/subscribed?sort=new');
    // The address changes before the first page's rows are drawn again.
    await expect.poll(() => titles(page)).toEqual(first);
  });

  test('Back finds the place: the batches loaded and the scroll position', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    await loadUntil(page, 46);
    const row = page.locator('.feed-list > li').nth(30);
    await row.scrollIntoViewIfNeeded();
    // The router saves the position from scroll events it throttles: a reader pauses before a press.
    await page.waitForTimeout(300);
    const y = await page.evaluate(() => scrollY);
    const title = await row.locator('.pb-post__title a').textContent();
    await row.locator('.pb-post__title a').click();
    await page.waitForURL(/\/post\//);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title!);
    await page.goBack();
    // Three batches read: the address holds 60 rows (the feed has 46).
    await page.waitForURL(/\/subscribed\?sort=new&n=60$/);
    // The loader reads the rows the address holds again (n), all at once, and the router puts the position back.
    await expect(page.locator('.feed-list > li')).toHaveCount(46);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
    await expect(page.locator('.feed-list > li').nth(30).locator('.pb-post__title a')).toHaveText(title!);
    expect(await page.evaluate(() => scrollY)).toBe(y);
    // A new visit to the same address (not Back) starts again at the first batch.
    await sortBy(page, 'Old');
    await page.waitForURL('**/subscribed?sort=old');
    await sortBy(page, 'New');
    await page.waitForURL('**/subscribed?sort=new');
    await expect(page.locator('.feed-list > li')).toHaveCount(20);
  });

  test('a vote cast in a later batch is still there after Back', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    await loadUntil(page, 40);
    const card = page.locator('.feed-list article', { hasText: `Followed ${seed.suffix} 30` });
    const up = card.getByRole('button', { name: 'Upvote' });
    const score = Number(await card.locator('.pb-vote__score').textContent());
    const saved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/_serverFn/'));
    await up.click();
    await saved;
    await card.locator('.pb-post__title a').click();
    await page.waitForURL(/\/post\//);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Followed ${seed.suffix} 30`);
    await page.goBack();
    await page.waitForURL(/\/subscribed\?sort=new&n=\d+$/);
    await expect(up).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('.pb-vote__score')).toHaveText(String(score + 1));
    // Taken back, so the next run starts from the same score.
    const unsaved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/_serverFn/'));
    await up.click();
    await unsaved;
  });

  test('a batch that fails offers Retry; focus waits, then goes to the first new post', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    let fail = true;
    await page.route(
      (url) => url.pathname.includes('/_serverFn/') && decodeURIComponent(url.search).includes('cursor'),
      (route) => (fail ? route.abort('failed') : route.fallback()),
    );
    await page.locator('.feed-list > li').last().scrollIntoViewIfNeeded();
    const retry = page.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await expect(page.locator('.feed-posts > [role="status"]')).toHaveText('More posts did not load.');
    // The real next page is still there beside it.
    await expect(page.locator('.pb-feed-end').getByRole('link', { name: 'Next page' })).toHaveAttribute('href', /cursor=/);
    // Failing again: focus goes back to Retry.
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(retry).toBeFocused();
    fail = false;
    await page.keyboard.press('Enter');
    await expect(page.locator('.feed-list > li')).toHaveCount(40);
    await expect(page.locator('.feed-list > li').nth(20).locator('.pb-post__title a')).toBeFocused();
    await expect(page.locator('.feed-posts > [role="status"]')).toHaveText('20 more posts loaded.');
  });

  test('a batch that loads on its own never moves focus', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const title = page.locator('.feed-list > li').nth(19).locator('.pb-post__title a');
    await title.focus();
    await title.scrollIntoViewIfNeeded();
    await expect(page.locator('.feed-list > li')).toHaveCount(40);
    await expect(title).toBeFocused();
  });

  test('Skip past the posts moves focus to what follows the list: the rail, else the end of the posts', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const skip = page.getByRole('button', { name: 'Skip past the posts' });
    // Out of sight until it has focus: the first Tab into the list reaches it.
    await page.getByRole('button', { name: /^View: / }).focus();
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('complementary', { name: 'About this feed' }).getByRole('link', { name: 'Browse communities' }),
    ).toBeFocused();
    // Narrower, the rail gives way and nothing follows the posts: focus waits at their end, where the next batch starts.
    await page.setViewportSize({ width: 1100, height: 900 });
    await skip.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.pb-feed-end')).toBeFocused();
  });

  test('Share copies the link where the system has no share sheet, and says so politely', async ({ page, context, baseURL }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
    await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined }));
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const card = page.locator('.feed-list article', { hasText: `Followed ${seed.suffix} 01` });
    const href = await card.locator('.pb-post__title a').getAttribute('href');
    await card.getByRole('button', { name: 'Share' }).click();
    await expect(card.getByRole('status')).toHaveText('Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(href!, baseURL).href);
    // Copy link, in the row's menu, does the same.
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await card.getByRole('button', { name: `More actions for Followed ${seed.suffix} 01` }).click();
    await page.getByRole('menuitem', { name: 'Copy link' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(href!, baseURL).href);
  });

  test("a row's exact date and time heads its menu, by keyboard and by touch, with no stop of its own", async ({
    page,
    browser,
    baseURL,
  }) => {
    const title = `Followed ${seed.suffix} 01`;
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const card = page.locator('.feed-list article', { hasText: title });
    const exact = (await card.locator('time').first().getAttribute('title'))!;
    expect(exact).toMatch(/\d{4}/);
    await card.getByRole('button', { name: `More actions for ${title}` }).focus();
    await page.keyboard.press('Enter');
    // Mux names the menu by its trigger.
    const menu = page.getByRole('menu', { name: `More actions for ${title}` });
    await expect(menu).toContainText(exact);
    // The date is the menu's heading, not one of its actions.
    await expect(menu.getByRole('menuitem', { name: exact })).toHaveCount(0);
    await page.keyboard.press('Escape');

    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, baseURL })).newPage();
    await signedIn(phone, seed.viewer.name);
    await gotoHydrated(phone, '/subscribed?sort=new');
    await phone
      .locator('.feed-list article', { hasText: title })
      .getByRole('button', { name: `More actions for ${title}` })
      .tap();
    await expect(phone.getByRole('menu', { name: `More actions for ${title}` })).toContainText(exact);
    await phone.context().close();
  });

  test('Share opens the system share sheet where there is one, and a cancel says nothing', async ({ page, baseURL }) => {
    await page.addInitScript(() => {
      const shared: unknown[] = [];
      Object.assign(window, { shared });
      Object.defineProperty(navigator, 'share', {
        value: async (data: unknown) => {
          shared.push(data);
          throw new DOMException('cancelled', 'AbortError');
        },
      });
    });
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const card = page.locator('.feed-list article', { hasText: `Followed ${seed.suffix} 02` });
    const href = await card.locator('.pb-post__title a').getAttribute('href');
    await card.getByRole('button', { name: 'Share' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { shared: unknown[] }).shared))
      .toEqual([{ title: `Followed ${seed.suffix} 02`, url: new URL(href!, baseURL).href }]);
    await expect(card.getByRole('status')).toHaveText('');
  });

  test('on a narrow phone the views are a 44px menu away, one with the sorts beside the site name, and nothing scrolls sideways', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await gotoHydrated(page, '/');
    // The site's name leaves the bar room for one menu, Sort holding the views; a brand pack's mark leaves room for
    // both (feed.css).
    const named = (await page.locator('.pb-frame-vh .pb-bar-brand > .muxui-text').count()) > 0;
    if (named) await expect(page.getByRole('button', { name: /^View: / })).toHaveCount(0);
    const menu = page.getByRole('button', { name: named ? 'Sort: Hot; View: Classic' : 'View: Classic' });
    const box = (await menu.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await menu.click();
    await page.getByRole('menuitem', { name: 'Compact', exact: true }).click();
    await expect(page.locator('.feed-list article').first()).toHaveAttribute('data-density', 'compact');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  test('on a phone the header and row controls are 44px targets', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    // The header's menus as the bar shows them: Sort and View, or Sort holding the views beside a site name.
    const menus = page.locator('.feed-menus button:visible');
    expect(await menus.count()).toBeGreaterThan(0);
    const controls = [
      ...(await menus.all()),
      page
        .locator('.feed-list article')
        .first()
        .getByRole('button', { name: /^More actions for / }),
    ];
    for (const control of controls) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height), (await control.getAttribute('aria-label')) ?? '').toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  });

  test('a vote from the feed is kept', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const card = page.locator('.feed-list article', { hasText: `Followed ${seed.suffix} 02` });
    const up = card.getByRole('button', { name: 'Upvote' });
    await expect(up).toHaveAttribute('aria-pressed', 'false');
    const saved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/_serverFn/'));
    await up.click();
    await expect(up).toHaveAttribute('aria-pressed', 'true');
    // Reloaded once the vote is saved: a reload sooner cancels the request, as it would in any browser.
    await saved;
    await expect(async () => {
      await page.reload();
      await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
      await expect(
        page.locator('.feed-list article', { hasText: `Followed ${seed.suffix} 02` }).getByRole('button', { name: 'Upvote' }),
      ).toHaveAttribute('aria-pressed', 'true');
    }).toPass();
  });

  test('a vote whose request fails goes back, and one message says it was not saved', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const cards = [3, 4].map((n) => page.locator('.feed-list article', { hasText: `Followed ${seed.suffix} 0${n}` }));
    const ids = await Promise.all(
      cards.map(async (card) => (await card.locator('.pb-post__title a').getAttribute('href'))!.split('/').pop()!),
    );
    await page.route(
      (url) => url.pathname.includes('/_serverFn/'),
      (route) => (ids.some((id) => isVoteOn(id)(route.request())) ? route.abort('failed') : route.fallback()),
    );
    // Two votes in a burst, both refused by the network: two rollbacks, one message.
    const before = await Promise.all(cards.map((card) => card.locator('.pb-vote__score').textContent()));
    for (const card of cards) await card.getByRole('button', { name: 'Upvote' }).click();
    const toast = page.locator('.muxui-toast');
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText('Vote not saved');
    await expect(toast).toContainText('Your vote was not saved. Try again in a moment.');
    // Announced: React Aria's toast content is an alert.
    await expect(toast.getByRole('alert')).toContainText('Vote not saved');
    for (const [index, card] of cards.entries()) {
      await expect(card.getByRole('button', { name: 'Upvote' })).toHaveAttribute('aria-pressed', 'false');
      await expect(card.locator('.pb-vote__score')).toHaveText(before[index]!);
    }
    await expect(toast).toHaveCount(1);
  });

  test('a vote still being saved survives a switch through all three densities', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/subscribed?sort=new');
    const card = page.locator('.feed-list article', { hasText: `Followed ${seed.suffix} 05` });
    const id = (await card.locator('.pb-post__title a').getAttribute('href'))!.split('/').pop()!;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname.includes('/_serverFn/'),
      async (route) => {
        if (isVoteOn(id)(route.request())) await gate;
        await route.fallback();
      },
    );
    const up = card.getByRole('button', { name: 'Upvote' });
    const score = Number(await card.locator('.pb-vote__score').textContent());
    const saved = page.waitForResponse((response) => isVoteOn(id)(response.request()));
    await up.click();
    for (const density of ['Card', 'Classic', 'Compact'] as const) {
      await view(page, density);
      await expect(card).toHaveAttribute('data-density', density.toLowerCase());
      await expect(up, density).toHaveAttribute('aria-pressed', 'true');
      await expect(card.locator('.pb-vote__score'), density).toHaveText(String(score + 1));
    }
    release();
    expect((await saved).ok()).toBe(true);
    await expect(up).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('.pb-vote__score')).toHaveText(String(score + 1));
  });

  test('a person who has declared 16+ gets the sensitive post; one who has not does not get it', async ({ page }) => {
    await signedIn(page, seed.viewer.name);
    await gotoHydrated(page, '/?sort=top');
    // A title-only post has no media to cover: it is flagged, and nothing is hidden behind Show.
    const card = page.locator('.feed-list article[data-sensitive]', { hasText: `Sensitive ${seed.suffix}` });
    await expect(card).toBeVisible();
    await expect(card).not.toHaveAttribute('data-hidden');
    await expect(card.getByRole('button', { name: 'Show' })).toHaveCount(0);
    await page.context().clearCookies();
    await signedIn(page, seed.undeclared.name);
    expect(await html(page, '/?sort=top')).not.toContain(`Sensitive ${seed.suffix}`);
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the sort and the next page are plain links, and the menus give way to them', async ({ page }) => {
    await page.goto('/?sort=new');
    await expect(page.getByRole('button', { name: /^Sort: / })).toBeHidden();
    const first = await postLinks(page);
    expect(first).toHaveLength(20);
    await page.getByRole('link', { name: 'Next page' }).click();
    await expect(page).toHaveURL(/cursor=/);
    const second = await postLinks(page);
    expect(second).toHaveLength(20);
    expect(second.filter((link) => first.includes(link))).toEqual([]);
    await page.getByRole('navigation', { name: 'Sort' }).getByRole('link', { name: 'Top' }).click();
    await expect(page).toHaveURL(/sort=top/);
    expect((await titles(page))[0]).toBe(`Picture ${seed.suffix}`);
  });

  test('Share, which needs scripts, is not offered; the post stays a plain link', async ({ page }) => {
    await page.goto('/?sort=new');
    const card = page.locator('.feed-list article').first();
    await expect(card.locator('.pb-post__title a')).toHaveAttribute('href', /^\/post\//);
    // Card and Classic carry Share once scripts run (Compact never does).
    await expect(card).not.toHaveAttribute('data-density', 'compact');
    await expect(card.getByRole('button', { name: 'Share' })).toHaveCount(0);
  });
});
