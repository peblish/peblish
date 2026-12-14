import { expect, test, type Page } from '@playwright/test';
import { seedWorld, signedInAdmin } from '../modlog/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// Fetching a page's data ahead and keeping it (shell/client-links.ts, shell/kept-pages.ts): a mouse resting on a
// link fetches its page's data, so the click that follows needs no request of its own; a page whose loader writes
// or spends something is never fetched ahead; a page left a moment ago comes back with no request, but for the
// few that always load fresh; and a change the viewer makes drops what is kept.
test.use({ viewport: { width: 1440, height: 900 } });

/** The router's data requests the page makes from now on. */
function dataRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/_serverFn/')) seen.push(request.url());
  });
  return seen;
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' });

test('a mouse resting on a feed link fetches its page, and the click then asks for nothing', async ({ page }) => {
  await gotoHydrated(page, '/');
  const seen = dataRequests(page);
  const local = sidebar(page).getByRole('link', { name: 'Local', exact: true });
  const fetched = page.waitForResponse((response) => new URL(response.url()).pathname.startsWith('/_serverFn/'));
  await local.hover();
  await fetched;
  expect(seen).toHaveLength(1);
  await local.click();
  await page.waitForURL('**/local');
  await expect(page.locator('#pb-main main.feed')).toBeVisible();
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Local' })).toBeVisible();
  expect(seen).toHaveLength(1);
});

test('a link whose page spends something on load (sign-up) is never fetched ahead', async ({ page }) => {
  await gotoHydrated(page, '/');
  const seen = dataRequests(page);
  await page.getByRole('banner').getByRole('link', { name: 'Sign up' }).hover();
  // Well past the rest the feed link above needed.
  await page.waitForTimeout(1_000);
  expect(seen).toEqual([]);
});

test('admin tabs: resting on one fetches it, but not Media; one left a moment ago comes back with no request; the report queue always asks again', async ({
  page,
}) => {
  test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
  await signedInAdmin(page, seedWorld());
  await gotoHydrated(page, '/admin/settings');
  const tabs = page.getByRole('navigation', { name: 'Admin sections' });
  const open = async (name: string) => {
    await tabs.getByRole('link', { name, exact: true }).click();
    await expect(tabs.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#pb-main main[aria-busy="true"]')).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(name);
  };
  // The tabs are the app's plain links: resting on one fetches its page, and the click asks for nothing more.
  const seen = dataRequests(page);
  const fetched = page.waitForResponse((response) => new URL(response.url()).pathname.startsWith('/_serverFn/'));
  await tabs.getByRole('link', { name: 'Pages', exact: true }).hover();
  await fetched;
  expect(seen).toHaveLength(1);
  await open('Pages');
  expect(seen).toHaveLength(1);
  // Media's loader takes a one-time notice: resting on it fetches nothing.
  await tabs.getByRole('link', { name: 'Media', exact: true }).hover();
  await page.waitForTimeout(1_000);
  expect(seen).toHaveLength(1);

  seen.length = 0;
  await open('Settings');
  expect(seen).toEqual([]);

  await open('Reports');
  await open('Pages');
  seen.length = 0;
  await open('Reports');
  expect(seen).toHaveLength(1);

  // A change drops what is kept: after a post from the page, Pages asks again.
  await page.evaluate(() => fetch('/admin/settings', { method: 'POST', body: new URLSearchParams({ intent: 'none' }) }));
  seen.length = 0;
  await open('Pages');
  expect(seen).toHaveLength(1);
});
