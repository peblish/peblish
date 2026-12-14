import { expect, test, type BrowserContextOptions, type Locator } from '@playwright/test';
import { expectAccessible, expectAccessibleOnPhone } from '../auth/support.ts';
import { seedWorld, signedInAdmin, type World } from '../modlog/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';
import { postFromPage, seedSafetyRows } from './support.ts';

// The staff lists (Invites, Bans, the report queue, Peers, Media's Blocked hashes) are two-line rows
// (admin/-rows.tsx) that fit the column: on a phone and on a computer every row stays inside it and
// the page never scrolls sideways. The spec seeds every row it measures (a peer, a site ban, a
// blocked hash, a quarantined upload and a report), so it passes alone on an empty database and in
// any order.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database and bucket for its seeds');

let world: World;
let session: BrowserContextOptions['storageState'];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  world = seedWorld();
  seedSafetyRows(world.admin.name);
  // One sign-in for the file: each one spends a one-time code, and a second in the same half minute waits for the next.
  const page = await browser.newPage();
  await signedInAdmin(page, world);
  const banned = await postFromPage(page, '/modlog/act', {
    intent: 'site_ban',
    person: world.spammer.actorId,
    reason: 'Narrow layout seed',
    public: 'on',
    duration: '7',
  });
  expect(banned.status, banned.body).toBe(200);
  // A Registration row whose label is one long word, the widest a cell gets.
  const invited = await postFromPage(page, '/admin/registration', {
    intent: 'create',
    label: `narrow-${'x'.repeat(48)}`,
    referrer: '',
    maxUses: '3',
    expires: 'never',
  });
  expect(invited.status, invited.body).toBe(200);
  session = await page.context().storageState();
  await page.context().close();
});

const pages = [
  '/admin/bans',
  '/admin/peers',
  '/admin/media?section=hashes',
  '/admin/media?section=review',
  '/admin/reports',
  '/admin/registration',
];

for (const width of [375, 320]) {
  test(`at ${width}px the admin safety pages do not scroll sideways, and each list's rows stay in the window`, async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await (await browser.newContext({ storageState: session, viewport: { width, height: 800 } })).newPage();
    for (const path of pages) {
      await gotoHydrated(page, path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const geometry = await page.evaluate(() => {
        const lists = [...document.querySelectorAll('main .adm-rows')].map((list) => ({
          named: Boolean(list.getAttribute('aria-label')),
          rows: list.children.length,
          edges: [...list.children].map((row) => {
            const box = row.getBoundingClientRect();
            return [box.left, box.right];
          }),
        }));
        window.scrollTo(10_000, 0);
        return { scroll: document.scrollingElement!.scrollWidth, scrolledBy: window.scrollX, width: window.innerWidth, lists };
      });
      expect(geometry.scroll, path).toBeLessThanOrEqual(geometry.width);
      expect(geometry.scrolledBy, path).toBe(0);
      // The review queue is a list of its own, not a staff list: its seeded row is listed.
      if (path === '/admin/media?section=review') await expect(page.getByTestId('quarantine-row').first()).toBeVisible();
      else {
        expect(geometry.lists.length, path).toBeGreaterThan(0);
        for (const list of geometry.lists) {
          expect(list.named, path).toBe(true);
          expect(list.rows, path).toBeGreaterThan(0);
          for (const [left, right] of list.edges) {
            expect(left, path).toBeGreaterThanOrEqual(0);
            expect(right, path).toBeLessThanOrEqual(geometry.width);
          }
        }
      }
    }
    await page.context().close();
  });
}

// The staff pages in the Commons frame: the page's name is the h1 in the frame's view header, the admin
// tabs sit under it, and the rail holds the queue's communities and the modlog's filters beside a page
// wide enough for it; where the rail gives way the modlog's filters show in the page.
test('the report queue and the modlog put their name in the view header and their places in the rail', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await (await browser.newContext({ storageState: session, viewport: { width: 1600, height: 900 } })).newPage();
  await gotoHydrated(page, '/admin/reports');
  await expect(page.getByRole('navigation', { name: 'Page' }).getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Reports' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // The queue promises what it holds: reports, never held posts.
  await expect(page.getByRole('main')).not.toContainText(/held/i);
  const places = page.getByRole('complementary', { name: 'About this place' }).getByRole('region', { name: 'Communities with reports' });
  const first = places.getByRole('link').first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page).toHaveURL(/[?&]community=/);
  await expect(places.locator('a[aria-current="page"]')).toHaveCount(1);
  await expectAccessible(page);

  await gotoHydrated(page, '/modlog');
  await expect(page.getByRole('navigation', { name: 'Page' }).getByRole('heading', { level: 1, name: 'Modlog' })).toBeVisible();
  const rail = page.getByRole('complementary', { name: 'Filters' });
  await expect(rail.getByRole('link', { name: /^All/ })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('main').getByRole('link', { name: /^All/ })).toBeHidden();
  await expectAccessible(page);

  // Narrower than the rail allows: the filters move into the page.
  await page.setViewportSize({ width: 960, height: 900 });
  await expect(rail).toBeHidden();
  await expect(page.getByRole('main').getByRole('region', { name: 'Filters' }).getByRole('link', { name: /^All/ })).toBeVisible();
  await page.context().close();
});

// The queue's inline filter follows the address: a community chosen in the rail shows in its select, so
// Apply keeps it rather than going back to All.
test('a community chosen in the queue’s rail is the inline filter’s choice, and Apply keeps it', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await (await browser.newContext({ storageState: session, viewport: { width: 1600, height: 900 } })).newPage();
  await gotoHydrated(page, '/admin/reports');
  const rail = page.getByRole('complementary', { name: 'About this place' }).getByRole('region', { name: 'Communities with reports' });
  const first = rail.getByRole('link').first();
  const handle = (await first.textContent())!.trim();
  await first.click();
  await expect(page).toHaveURL(/[?&]community=/);
  const community = new URL(page.url()).searchParams.get('community');
  const select = page.getByRole('main').getByRole('combobox', { name: 'Community' });
  await expect(select).toHaveValue(community!);
  await expect(select.locator('option:checked')).toHaveText(handle);
  await page.getByRole('main').getByRole('button', { name: 'Apply' }).click();
  await page.waitForURL(/[?&]community=/);
  expect(new URL(page.url()).searchParams.get('community')).toBe(community);
  await page.context().close();
});

// At 1080 the rail gives way even beside the folded sidebar (the page is narrower than 62rem): the inline filter
// is the way to choose a community there, and Apply keeps the choice.
test('at 1080px the queue’s inline filter chooses a community where the rail has given way', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await (await browser.newContext({ storageState: session, viewport: { width: 1080, height: 900 } })).newPage();
  await gotoHydrated(page, '/admin/reports');
  await expect(page.getByRole('complementary', { name: 'About this place' })).toBeHidden();
  const select = page.getByRole('main').getByRole('combobox', { name: 'Community' });
  await expect(select).toBeVisible();
  const choice = await select.locator('option').nth(1).getAttribute('value');
  await select.selectOption(choice!);
  await page.getByRole('main').getByRole('button', { name: 'Apply' }).click();
  await page.waitForURL(/[?&]community=/);
  expect(new URL(page.url()).searchParams.get('community')).toBe(choice);
  await expect(page.getByRole('main').getByRole('combobox', { name: 'Community' })).toHaveValue(choice!);
  await page.context().close();
});

// On a computer every admin tab keeps the site's one column: the centre column (between its hairlines, a rail's
// left out) is as wide as Settings' and has its edges, at 1440 and 1280 with the sidebar open and folded. Beside
// the report queue's rail it slides left where the rail would pass the page's gutter (shell.css), never wider. The
// page never scrolls sideways, and every row of a staff list stays inside the column. The site pages list is a
// table still (e2e/admin/staff-tables.serial.spec.ts), which may hold nothing yet. Each fold is the viewer's
// choice, in the cookie the server draws by.
test('on a computer every admin tab has the column of Settings and never scrolls sideways, and each list keeps its rows in the column', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(150_000);
  const lists = ['/admin/bans', '/admin/peers', '/admin/reports', '/admin/media?section=hashes', '/admin/pages', '/admin/registration'];
  for (const width of [1440, 1280])
    for (const side of ['open', 'rail'] as const) {
      const context = await browser.newContext({ storageState: session, viewport: { width, height: 900 } });
      await context.addCookies([{ name: 'peblish_side', value: side, url: baseURL! }]);
      const page = await context.newPage();
      /** The page's sideways overflow, the centre column's edges, its list rows, and whether every one stays in the column. */
      const measure = () =>
        page.evaluate(() => {
          const frame = document.querySelector('#pb-main')!;
          const left = frame.getBoundingClientRect().left;
          const column = parseFloat(getComputedStyle(frame).gridTemplateColumns.split(' ')[0]!) + 2;
          const rows = [...document.querySelectorAll('main .adm-rows > li')];
          return {
            page: document.scrollingElement!.scrollWidth - window.innerWidth,
            column: { left: Math.round(left), width: Math.round(column) },
            rail: Boolean(frame.querySelector(':scope > .pb-rail')?.getClientRects().length),
            rows: rows.length,
            inside: rows.every((row) => {
              const box = row.getBoundingClientRect();
              return box.left >= left && box.right <= left + column;
            }),
          };
        });
      await gotoHydrated(page, '/admin/settings');
      const { column } = await measure();
      for (const path of lists) {
        const at = `${path} at ${width}px, sidebar ${side}`;
        await gotoHydrated(page, path);
        await expect(page.getByRole('button', { name: 'Sidebar', exact: true })).toHaveAttribute('aria-expanded', String(side === 'open'));
        const { rows, ...geometry } = await measure();
        // Every list but the site pages' (a table, which may hold nothing) has the beforeAll's seeded rows to measure.
        if (path !== '/admin/pages') expect(rows, at).toBeGreaterThan(0);
        expect(geometry, at).toEqual({
          page: 0,
          column: { left: geometry.rail ? Math.min(geometry.column.left, column.left) : column.left, width: column.width },
          rail: geometry.rail,
          inside: true,
        });
      }
      await context.close();
    }
});

for (const width of [320, 390]) {
  test(`at ${width}px the queue rows’ Open, Show and details links are 44px targets`, async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await (await browser.newContext({ storageState: session, viewport: { width, height: 800 } })).newPage();
    await gotoHydrated(page, '/admin/reports');
    const links = page.locator('.rq-list').getByRole('link', { name: /^(Open|Show|Hide|Reporters and details)$/ });
    const sizes = await links.evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return { name: node.textContent, height: Math.round(box.height), width: Math.round(box.width) };
      }),
    );
    expect(sizes.map((size) => size.name)).toEqual(expect.arrayContaining(['Open', 'Show', 'Reporters and details']));
    expect(sizes.filter((size) => size.height < 44 || size.width < 44)).toEqual([]);
    await page.context().close();
  });
}

test('on a phone the admin tabs and the modlog filters are 44px targets', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await (await browser.newContext({ storageState: session, viewport: { width: 390, height: 844 } })).newPage();
  const shortest = (links: Locator) => links.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)));
  await gotoHydrated(page, '/admin/bans');
  const tabs = await shortest(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link'));
  expect(tabs.length).toBeGreaterThan(1);
  expect(tabs.filter((height) => height < 44)).toEqual([]);
  await gotoHydrated(page, '/admin/reports');
  const queue = await shortest(
    page.getByRole('navigation', { name: 'Report queue' }).getByRole('link').or(page.locator('.rq-filter').locator('select, button')),
  );
  expect(queue.length).toBeGreaterThan(4);
  expect(queue.filter((height) => height < 44)).toEqual([]);
  await gotoHydrated(page, '/modlog');
  const filters = await shortest(page.getByRole('main').getByRole('region', { name: 'Filters' }).getByRole('link'));
  expect(filters.length).toBeGreaterThan(1);
  expect(filters.filter((height) => height < 44)).toEqual([]);
  await expectAccessibleOnPhone(page);
  await page.context().close();
});
