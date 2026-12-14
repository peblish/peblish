import { expect, test } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';

// The view header's info button (shell/rail-info.tsx): where the rail gives way it opens the rail's panels, in a
// popover on a computer and in a bottom sheet on a phone; beside the rail, and without scripts, it is not drawn.
// The post page's is detail.spec.ts's, which has a seeded thread.

const info = (name: string) => ({ name, exact: true });

test('the info button shows exactly where the rail does not, at the same width with the sidebar open or folded', async ({
  page,
  context,
  baseURL,
}) => {
  const button = page.getByRole('button', info('About this feed'));
  const rail = page.locator('.pb-rail');
  for (const side of ['open', 'rail']) {
    await context.addCookies([{ name: 'peblish_side', value: side, url: baseURL! }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoHydrated(page, '/');
    // The rail shows from 1289px (WIDE_AT, side-state.ts), where the open sidebar leaves the page 62rem; folding
    // the sidebar below it gives the page room but does not bring the rail back. A phone's 600px has none.
    for (const width of [1440, 1295, 1289, 1288, 1280, 1100, 1000, 600]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(rail, `${side} at ${width}px`).toBeVisible({ visible: width >= 1289 });
      await expect(button, `${side} at ${width}px`).toBeVisible({ visible: width < 1289 });
    }
  }
});

test('where the rail gives way, the info button opens the rail’s panel in a popover and gives focus back', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await gotoHydrated(page, '/');
  await expect(page.locator('.pb-rail')).toBeHidden();
  const button = page.getByRole('button', info('About this feed'));
  await button.click();
  const popover = page.getByRole('dialog', info('About this feed'));
  await expect(popover.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(popover.getByRole('link', { name: 'Browse communities' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(button).toBeFocused();
});

test('on a phone the directory’s info button opens a bottom sheet, which its close button shuts', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 844 });
  await gotoHydrated(page, '/communities');
  const button = page.getByRole('button', info('About the directory'));
  await button.click();
  const sheet = page.getByRole('dialog', info('About the directory'));
  await expect(sheet).toHaveAttribute('data-muxui-presentation', 'sheet');
  await expect(sheet.getByRole('link', { name: 'Find a community' })).toBeVisible();
  // Once it has slid in, the sheet sits on the window's bottom edge.
  await expect
    .poll(async () => {
      const box = (await sheet.boundingBox())!;
      return Math.round(box.y + box.height);
    })
    .toBe(844);
  await sheet.getByRole('button', { name: 'Close dialog' }).click();
  await expect(sheet).toBeHidden();
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(600);
});

test('on a narrow phone whose bar shows the site’s name, the info button gives way so the page’s name stays whole', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoHydrated(page, '/communities');
  await expect(page.locator('.pb-bar-brand > .muxui-text')).toBeVisible();
  await expect(page.getByRole('button', info('About the directory'))).toBeHidden();
  const title = page.getByRole('heading', { level: 1, name: 'Communities' });
  expect((await title.boundingBox())!.height).toBeLessThan(30);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 1000, height: 800 } });

  test('the info button is not drawn, so none is left that does nothing', async ({ page }) => {
    for (const path of ['/', '/communities']) {
      await page.goto(path);
      await expect(page.locator('.pb-rail-info button'), path).toBeHidden();
    }
  });
});
