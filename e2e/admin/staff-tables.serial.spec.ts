import { expect, test, type BrowserContextOptions } from '@playwright/test';
import { postFromPage } from '../admin-safety/support.ts';
import { seedWorld, signedInAdmin } from '../modlog/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The site pages table, populated, at the widths e2e/admin-safety/narrow.spec.ts holds the other staff
// tables to: wider than the column on a phone, it scrolls inside its card, a named region and a keyboard stop;
// on a computer the card is a stop exactly while the table is wider than it; and the page never scrolls sideways. Serial, after pages.serial.spec.ts: adding
// the shipped drafts is a site-wide change, and that spec starts from a fresh instance with no pages.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 90_000 });

let session: BrowserContextOptions['storageState'];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  // Wide enough for the open sidebar (WIDE_AT), so the saved session's fold cookie starts the computer test open.
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await signedInAdmin(page, seedWorld());
  // Adds whichever shipped drafts are missing (none, after pages.serial.spec.ts).
  const seeded = await postFromPage(page, '/admin/pages', { intent: 'seed' });
  expect(seeded.status, seeded.body).toBe(200);
  session = await page.context().storageState();
  await page.context().close();
});

for (const width of [375, 320]) {
  test(`at ${width}px the site pages table scrolls inside its named card`, async ({ browser }) => {
    const page = await (await browser.newContext({ storageState: session, viewport: { width, height: 800 } })).newPage();
    await gotoHydrated(page, '/admin/pages');
    const card = page.getByRole('region', { name: 'Pages', exact: true });
    await expect(card.getByRole('grid', { name: 'Pages' })).toBeVisible();
    await expect(card).toHaveAttribute('tabindex', '0');
    const geometry = await page.evaluate(() => {
      const table = document.querySelector('main .muxui-table')!.parentElement!;
      const box = table.getBoundingClientRect();
      return {
        page: document.scrollingElement!.scrollWidth - window.innerWidth,
        inside: table.scrollWidth > table.clientWidth,
        right: box.right,
      };
    });
    expect(geometry).toEqual({ page: 0, inside: true, right: expect.any(Number) });
    expect(geometry.right).toBeLessThanOrEqual(width);
    await page.context().close();
  });
}

test('on a computer the site pages card is a stop exactly while its table overflows it, and the page never scrolls sideways', async ({
  browser,
}) => {
  const page = await (await browser.newContext({ storageState: session, viewport: { width: 1440, height: 900 } })).newPage();
  const fold = async () => (await page.context().cookies()).find((cookie) => cookie.name === 'peblish_side')?.value ?? '';
  for (const width of [1440, 1280, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    // The sidebar folds below WIDE_AT (shell/side-state.ts) from the open page; the next is drawn so.
    await expect.poll(fold).toBe(width < 1289 ? 'narrow' : '');
    await gotoHydrated(page, '/admin/pages');
    const card = page.getByRole('region', { name: 'Pages', exact: true });
    await expect(card.getByRole('grid')).toBeVisible();
    const geometry = await page.evaluate(() => {
      const table = document.querySelector('main .muxui-table')!.parentElement!;
      return { page: document.scrollingElement!.scrollWidth - window.innerWidth, card: table.scrollWidth - table.clientWidth };
    });
    expect(geometry.page, `at ${width}px`).toBe(0);
    // The column is wide enough for the table at some widths (shell.css); where it is not, the table scrolls in the card.
    if (geometry.card > 0) await expect(card, `at ${width}px`).toHaveAttribute('tabindex', '0');
    else await expect(card, `at ${width}px`).not.toHaveAttribute('tabindex');
  }
  await page.context().close();
});
