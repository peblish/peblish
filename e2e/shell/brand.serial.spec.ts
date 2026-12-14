import { expect, test, type Page } from '@playwright/test';
import { closePools } from '../../packages/core/src/db/pools.ts';
import { readSetting } from '../../packages/core/src/settings/read.ts';
import { seedSetting } from '../../packages/core/src/testing/seed-a.ts';
import type { SiteBrand } from '../../packages/schema/src/site-settings.ts';
import { expectAccessible, expectAccessibleOnPhone } from '../auth/support.ts';
import { prefsCookie } from '../support/kit.ts';
import { gotoHydrated } from '../support/route-marker.ts';
import { siteName } from '../support/site-name.ts';

// The instance brand layer (site.brand, packages/ui/src/brand): with no pack the shell is as before packs; with the
// feddit pack, its mark and wordmark, its theme, its icons and its theme colour. It saves site settings every page
// reads, so it is a serial spec, and it puts them back after.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database to set site.brand (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });

let saved: { brand: SiteBrand; name: string } | undefined;
const brand = async (pack: SiteBrand, name: string) => {
  await seedSetting('site.brand', pack);
  await seedSetting('site.name', name);
};
test.beforeAll(async () => {
  saved = { brand: await readSetting('site.brand'), name: await readSetting('site.name') };
});
test.afterAll(async () => {
  if (saved) await brand(saved.brand, saved.name);
  await closePools();
});

/** The wordmark face's load states (one per @font-face of that family), once the page's fonts have settled. */
const wordmarkFaces = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((face) => face.family.replace(/"/g, '') === 'Feddit Wordmark').map((face) => face.status);
  });

test('with no pack the brand is the site name as text, and the head has no pack sheets, icons or theme colour', async ({ page }) => {
  await brand('', 'Brand Test');
  await gotoHydrated(page, '/');
  await expect(page.locator('.pb-brand')).toHaveText('Brand Test');
  await expect(page.locator('.pb-brand')).not.toHaveAttribute('aria-label');
  await expect(page.locator('.pb-brand-lockup')).toHaveCount(0);
  await expect(
    page.locator('link#pb-brand-theme-css, link#pb-brand-css, link[rel="icon"], link[rel="apple-touch-icon"], meta[name="theme-color"]'),
  ).toHaveCount(0);
  expect(await siteName(page)).toBe('Brand Test');
});

test("site.brand names the pack's Mux-compiled theme on <html> and links its sheet first; with no pack, neither", async ({ page }) => {
  const themeLinks = () => page.locator('link[rel="stylesheet"][id^="pb-brand-"]').evaluateAll((nodes) => nodes.map((node) => node.id));
  await brand('feddit', 'Feddit');
  await gotoHydrated(page, '/');
  await expect(page.locator('html')).toHaveAttribute('data-muxui-theme', 'feddit');
  expect(await themeLinks()).toEqual(['pb-brand-theme-css', 'pb-brand-css']);
  // The theme paints: the raised surface is Mux's tint of the pack's own neutral step, not the default theme's tint.
  // Since Mux UI c22 both are translucent tints (`color-mix` into transparent), so they differ in what they mix.
  const raised = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--muxui-semantic-surface-raised').trim());
  const packRaised = await raised();
  expect(packRaised).toMatch(/^color-mix\(/);
  await brand('', 'Brand Test');
  await gotoHydrated(page, '/');
  await expect(page.locator('html')).not.toHaveAttribute('data-muxui-theme');
  expect(await themeLinks()).toEqual([]);
  expect(await raised()).not.toBe(packRaised);
});

test("the feddit pack: the mark with its shadow and the lowercase wordmark in the pack's face, the link named by the site name", async ({
  page,
  request,
}) => {
  await brand('feddit', 'Feddit');
  await gotoHydrated(page, '/');
  const home = page.getByRole('link', { name: 'Feddit', exact: true });
  await expect(home).toHaveClass(/pb-brand\b/);
  await expect(home.locator('svg')).toBeVisible();
  // The mark's shadow is a served file drawn over the whole mark, not paths in the page.
  const shadow = home.locator('svg > image');
  const href = (await shadow.getAttribute('href'))!;
  const shadowResponse = await request.get(href, { headers: { accept: 'image/*' } });
  expect(shadowResponse.status(), href).toBe(200);
  expect(shadowResponse.headers()['content-type'], href).toMatch(/image\/svg\+xml/);
  const [markBox, shadowBox] = [await home.locator('svg').boundingBox(), await shadow.boundingBox()];
  expect(shadowBox!.width).toBeCloseTo(markBox!.width, 0);
  expect(shadowBox!.height).toBeCloseTo(markBox!.height, 0);
  const wordmark = home.locator('.pb-brand-lockup__wordmark');
  await expect(wordmark).toHaveText('feddit');
  const face = await wordmark.evaluate((element) => {
    const style = getComputedStyle(element);
    return { family: style.fontFamily, weight: style.fontWeight, transform: style.textTransform };
  });
  expect(face).toMatchObject({ family: expect.stringMatching(/^"Feddit Wordmark",/), weight: '700', transform: 'lowercase' });
  expect(await wordmarkFaces(page)).toEqual(['loaded']);
  expect(await siteName(page)).toBe('Feddit');
  await expect(page).toHaveTitle(/· Feddit$/);
  // The pack's tokens reach the page: its brand blue, its doubled radii and medium labels.
  const tokens = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const token = (name: string) => root.getPropertyValue(name).trim();
    return {
      brand: token('--muxui-reference-color-brand-60'),
      radius: token('--muxui-reference-dimension-radius-m'),
      label: token('--muxui-semantic-typography-strong-font-weight'),
    };
  });
  expect(tokens).toEqual({ brand: '#007ba7', radius: '1rem', label: '500' });
  await expectAccessible(page);
});

test('the head links the pack sheets and its icons, all served, and a theme colour per scheme', async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await brand('feddit', 'Feddit');
  await gotoHydrated(page, '/');
  const links = await page
    .locator('link#pb-brand-theme-css, link#pb-brand-css, link[rel="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((nodes) => nodes.map((node) => ({ rel: node.getAttribute('rel')!, href: node.getAttribute('href')! })));
  expect(links.map(({ rel }) => rel)).toEqual(['stylesheet', 'stylesheet', 'icon', 'icon', 'apple-touch-icon']);
  const types = { stylesheet: /text\/css/, icon: /image\/(svg\+xml|png)/, 'apple-touch-icon': /image\/png/ } as const;
  for (const { rel, href } of links) {
    const response = await request.get(href, { headers: { accept: rel === 'stylesheet' ? 'text/css' : 'image/*' } });
    expect(response.status(), href).toBe(200);
    expect(response.headers()['content-type'], href).toMatch(types[rel as keyof typeof types]);
  }
  // The system's scheme: both colours by media query; a chosen scheme: its own.
  const colours = () => page.locator('meta[name="theme-color"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('content')));
  expect(await colours()).toEqual(['#f1f4f6', '#242a2f']);
  await context.addCookies([{ ...prefsCookie('card', 'dark'), url: baseURL }]);
  await gotoHydrated(page, '/');
  expect(await colours()).toEqual(['#242a2f']);
});

test('on a phone the bar shows the mark alone, named by the site name, and the wordmark face is not fetched', async ({ browser }) => {
  await brand('feddit', 'Feddit');
  const page = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
  try {
    await gotoHydrated(page, '/');
    const bar = page.locator('.pb-bar-brand');
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAccessibleName('Feddit');
    await expect(bar.locator('svg')).toBeVisible();
    await expect(bar).toHaveText('');
    expect(await wordmarkFaces(page)).toEqual(['unloaded']);
    await expectAccessibleOnPhone(page);
  } finally {
    await page.context().close();
  }
});

test("a site name without the wordmark shows beside the mark instead, so the link's name holds what it shows", async ({ page }) => {
  await brand('feddit', 'Acme Commons');
  await gotoHydrated(page, '/');
  const home = page.locator('.pb-brand');
  await expect(home).toHaveAccessibleName('Acme Commons');
  await expect(home).toHaveText('Acme Commons');
  await expect(home.locator('svg')).toBeVisible();
  await expect(home.locator('.pb-brand-lockup__wordmark')).toHaveCount(0);
  await expectAccessible(page);
});

test('in dark, the pack keeps the brand and the page accessible', async ({ page, context, baseURL }) => {
  await brand('feddit', 'Feddit');
  await context.addCookies([{ ...prefsCookie('card', 'dark'), url: baseURL }]);
  await gotoHydrated(page, '/');
  await expect(page.locator('html')).toHaveAttribute('data-muxui-color-scheme', 'dark');
  await expect(page.getByRole('link', { name: 'Feddit', exact: true }).locator('.pb-brand-lockup__wordmark')).toHaveText('feddit');
  await expectAccessible(page);
});
