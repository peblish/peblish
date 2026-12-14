import { expect, test, type Page } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';

// The shell before its scripts run. Andrew's rule: readable without JavaScript, interactive with
// it. The Mux UI menus, the dark mode switch and the phone drawer need scripts; the page, the
// sidebar column and its links do not.

/** Holds every script request until the returned function is called, so the page stays server-rendered. */
async function holdScripts(page: Page): Promise<() => void> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname.endsWith('.js'),
    async (route) => {
      await gate;
      await route.continue().catch(() => undefined);
    },
  );
  return release;
}

const phone = { width: 390, height: 800 };

test('the bar and its controls are in the server HTML, and work once the page hydrates', async ({ page }) => {
  const release = await holdScripts(page);
  try {
    await page.goto('/', { waitUntil: 'commit' });
    const side = page.getByRole('complementary', { name: 'Sidebar' });
    const toggle = side.getByRole('button', { name: 'Dark mode' });
    await expect(toggle).toBeVisible();
    expect(await page.locator('html').getAttribute('data-shell-hydrated')).toBeNull();

    release();
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  } finally {
    release();
  }
});

test('with scripts off, the page reads and the sidebar links are plain links', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const side = page.getByRole('complementary', { name: 'Sidebar' });
    const feeds = side.getByRole('navigation', { name: 'Feeds and communities' });
    for (const name of ['Home', 'Local', 'Privacy']) await expect(feeds.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/sign-in');
    await expect(page.getByRole('banner').getByRole('link', { name: 'Find a community' })).toHaveAttribute('href', '/communities');
    // The dark mode switch needs scripts: its foot is not drawn, so it leaves no gap.
    await expect(side.locator('.pb-side__theme')).toBeHidden();
    // The fold needs scripts: its button is not drawn, and the sidebar stays open.
    await expect(page.getByRole('button', { name: 'Sidebar', exact: true })).toBeHidden();
    await feeds.getByRole('link', { name: 'Local', exact: true }).click();
    await page.waitForURL('**/local');
    await expect(page.getByRole('main')).toBeVisible();
  } finally {
    await context.close();
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: phone });

  test('with scripts off, the top bar, the bottom bar and the page still render', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: phone, baseURL });
    try {
      const page = await context.newPage();
      await page.goto('/');
      // The drawer needs scripts: its button gives way to the Sidebar laid out under the page (no-script.spec.ts).
      await expect(page.getByRole('button', { name: 'Open navigation' })).toBeHidden();
      await expect(page.getByRole('complementary', { name: 'Sidebar' })).toBeVisible();
      const bar = page.getByRole('navigation', { name: 'Page', exact: true });
      await expect(bar.getByRole('link', { name: 'Find a community' })).toHaveAttribute('href', '/communities');
      // Back needs scripts, so the server draws the mark in its place.
      await expect(bar.locator('.pb-bar-brand')).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/auth/sign-in',
      );
      await expect(page.getByRole('main')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('a drawer closes on a client-side navigation and stays closed on Back', async ({ page }) => {
    await gotoHydrated(page, '/');
    const open = page.getByRole('button', { name: 'Open navigation' });
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    await open.click();
    await drawer.getByRole('link', { name: 'Local', exact: true }).click();
    await page.waitForURL('**/local');
    await expect(drawer).toBeHidden();
    await expect(open).toHaveAttribute('aria-expanded', 'false');
    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/');
    await expect(drawer).toBeHidden();
  });
});
