import { expect, test, type Browser, type Page } from '@playwright/test';
import { landed, signIn, type Admin } from '../auth/support.ts';
import { gotoHydrated, recordConsole } from '../support/route-marker.ts';
import { seedAdm, signInAdmin } from './support.ts';

// The admin Custom code tab (pick B, three fields) and where the code goes: saved by an admin, in every page it
// applies to and in none it is kept from, a navigation across that line loading the whole document, hydration
// unharmed by each kind of snippet, the 256 KB limit, the tab hidden from a moderator, and the modlog row for anyone
// who reads the modlog with its before and after for admins only. The code changes every page, so this is a serial spec; it clears the code before and after.
// Every snippet is inline or same-origin, so nothing leaves the test server.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
// Each test loads many whole pages, which the dev server builds on first use.
test.describe.configure({ mode: 'serial', timeout: 120_000 });

type Account = { name: string; password: string };
type Seeded = { admin: Admin; moderator: Account; member: Account; community: { handle: string }; post: { id: string } };

const header = [
  '<!-- e2e: as a provider hands it over -->',
  '<meta name="pb-e2e-custom" content="header">',
  '<link rel="help" href="/about" data-e2e-custom>',
  '<script>window.__pbHeader = (window.__pbHeader || 0) + 1;</script>',
  '<noscript><img src="/e2e-pixel.gif" alt=""></noscript>',
].join('\n');
const footer = [
  '<script>window.__pbFooter = (window.__pbFooter || 0) + 1;</script>',
  '<noscript><img src="/e2e-pixel.gif" alt=""></noscript>',
  '<div id="pb-e2e-footer" hidden>footer</div>',
].join('\n');
const css = 'html { --pb-e2e-custom: on; }\n.pb-e2e-never { color: red; }';

let seeded: Seeded;
let page: Page;
test.beforeAll(async ({ browser }) => {
  seeded = seedAdm('e2e-custom-code') as Seeded;
  page = await (await browser.newContext()).newPage();
  await signInAdmin(page, seeded.admin);
});
test.afterAll(async () => {
  seedAdm('custom-code-reset');
  await page.context().close();
});

/** What of the code a page has: the CSS element, the header's tags, the footer's element, and the scripts' runs. */
async function present(on: Page) {
  return on.evaluate(() => ({
    css: document.querySelectorAll('head > style#pb-custom-css').length,
    cssApplied: getComputedStyle(document.documentElement).getPropertyValue('--pb-e2e-custom').trim(),
    meta: document.querySelectorAll('head > meta[name="pb-e2e-custom"]').length,
    link: document.querySelectorAll('head > link[data-e2e-custom]').length,
    footer: document.querySelectorAll('body > #pb-e2e-footer').length,
    header: (window as { __pbHeader?: number }).__pbHeader ?? 0,
    footerRan: (window as { __pbFooter?: number }).__pbFooter ?? 0,
  }));
}
const all = { css: 1, cssApplied: 'on', meta: 1, link: 1, footer: 1, header: 1, footerRan: 1 };
const none = { css: 0, cssApplied: '', meta: 0, link: 0, footer: 0, header: 0, footerRan: 0 };

/** A signed-out visitor's page. */
async function visitor(browser: Browser) {
  return (await browser.newContext()).newPage();
}

/** A page signed in as `account` (no admin). */
async function signedIn(browser: Browser, account: Account) {
  const on = await (await browser.newContext()).newPage();
  await on.goto('/auth/sign-in');
  await signIn(on, account.name, account.password);
  await landed(on, '/');
  return on;
}

/** At `path` after a click, whether the router moved there or a whole page loaded, and hydrated. */
async function arrived(on: Page, path: string | RegExp | ((url: URL) => boolean)) {
  await on.waitForURL(path, { waitUntil: 'commit' });
  await on.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
}

/** The sidebar's link to the communities directory (the bar's "Find a community" opens a dialog instead). */
const directory = 'a.muxui-sidebar__nav-link[href="/communities"]';

/** Marks the document, so a later look can tell a full load (the mark gone) from a client-side move (still there). */
const mark = (on: Page) => on.evaluate(() => ((window as { __pbSame?: boolean }).__pbSame = true));
const sameDocument = (on: Page) => on.evaluate(() => (window as { __pbSame?: boolean }).__pbSame === true);

/** Fills one field's form and saves it. */
async function save(field: 'Header' | 'Footer' | 'CSS', text: string) {
  const form = page.getByRole('form', { name: field, exact: true });
  await form.getByRole('textbox').fill(text);
  await form.getByRole('button', { name: 'Save' }).click();
  await landed(page, /\/admin\/custom-code\?saved=/);
  await expect(page.getByRole('form', { name: field, exact: true }).getByRole('status')).toHaveText('Saved.');
}

test('an admin saves a header, a footer and CSS, each with its own Save and who changed it last', async () => {
  const console = recordConsole(page);
  await gotoHydrated(page, '/admin/custom-code');
  const tabs = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(tabs.getByRole('link', { name: 'Custom code' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Custom code can do anything a page can')).toBeVisible();
  await save('Header', header);
  await save('Footer', footer);
  await save('CSS', css);
  for (const field of ['Header', 'Footer', 'CSS']) {
    const form = page.getByRole('form', { name: field, exact: true });
    await expect(form.getByText(`Last changed by @${seeded.admin.name},`)).toBeVisible();
  }
  // Stored as pasted.
  await expect(page.getByRole('form', { name: 'Header', exact: true }).getByRole('textbox')).toHaveValue(header);
  expect(console.hydrationProblems()).toEqual([]);
});

test('the code is on Home, a post and a community, hydration unharmed, and nowhere it is kept from', async ({ browser }) => {
  const reader = await visitor(browser);
  for (const path of ['/', `/post/${seeded.post.id}`, `/c/${seeded.community.handle}`]) {
    const console = recordConsole(reader);
    await gotoHydrated(reader, path);
    await reader.waitForLoadState('load');
    expect(await present(reader), path).toEqual(all);
    // As served: the CSS and then the header end <head>, after the app's own styles; the footer ends the document,
    // after the router's scripts; each once.
    const html = await (await reader.request.get(path)).text();
    expect(html, path).toContain(`<style id="pb-custom-css">${css}</style>${header}</head>`);
    expect(html.indexOf('rel="stylesheet"'), path).toBeLessThan(html.indexOf('pb-custom-css'));
    expect(html.endsWith(`${footer}</body></html>`), path).toBe(true);
    expect(html.split(header).length + html.split(footer).length, path).toBe(4);
    expect(console.hydrationProblems(), path).toEqual([]);
    // No script failed (the lane's data may hold remote images that fail to load, which is not this).
    expect(
      console.problems().filter(({ type }) => type === 'pageerror'),
      path,
    ).toEqual([]);
  }
  // Hydrated for real: a client-side move works, and the code's scripts ran once.
  await reader.goto('/');
  await reader.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await mark(reader);
  await reader.locator(directory).click();
  await arrived(reader, '/communities');
  expect(await sameDocument(reader)).toBe(true);
  expect(await present(reader)).toEqual(all);

  await gotoHydrated(reader, '/auth/sign-in');
  expect(await present(reader)).toEqual(none);
  for (const path of ['/admin/custom-code', '/settings/security']) {
    await gotoHydrated(page, path);
    expect(await present(page), path).toEqual(none);
  }
  await reader.context().close();
});

test('a link across the line loads the whole document, both ways; one on the same side does not', async ({ browser }) => {
  const reader = await visitor(browser);
  await gotoHydrated(reader, '/');
  await mark(reader);
  // Into a page the code is kept from: a full load, and no code.
  await reader.locator('a[href="/auth/sign-in"]').first().click();
  await arrived(reader, /\/auth\/sign-in/);
  expect(await sameDocument(reader)).toBe(false);
  expect(await present(reader)).toEqual(none);
  // Between two such pages: client-side.
  await mark(reader);
  await reader.locator('main a[href="/auth/sign-up"]').first().click();
  await arrived(reader, /\/auth\/sign-up/);
  expect(await sameDocument(reader)).toBe(true);
  // Back out to a page it applies to: a full load, with the code.
  await reader.locator(directory).click();
  await arrived(reader, '/communities');
  expect(await sameDocument(reader)).toBe(false);
  expect(await present(reader)).toEqual(all);
  // Back, across the line again: the sign-up page, as a document of its own, without it.
  await reader.goBack();
  await arrived(reader, /\/auth\/sign-up/);
  expect(await present(reader)).toEqual(none);
  // An address with a #fragment, which the browser would only scroll to: still a full load, both ways.
  for (const [href, expected] of [
    ['/auth/sign-in#top', none],
    ['/#top', all],
  ] as const) {
    await gotoHydrated(reader, expected === all ? '/auth/sign-in' : '/');
    await mark(reader);
    await reader.evaluate((to) => {
      const link = Object.assign(document.createElement('a'), { href: to, id: 'pb-e2e-link', textContent: 'Go' });
      document.querySelector('main')?.prepend(link);
    }, href);
    await reader.locator('#pb-e2e-link').click({ noWaitAfter: true });
    await arrived(reader, (url) => url.pathname + url.hash === href);
    expect(await sameDocument(reader), href).toBe(false);
    expect(await present(reader), href).toEqual(expected);
  }
  // Hovered first, so the router preloads the page, then clicked: still a full load.
  await gotoHydrated(reader, '/');
  await mark(reader);
  const signIn = reader.locator('a[href="/auth/sign-in"]').first();
  await signIn.hover();
  await reader.waitForTimeout(1000);
  await signIn.click();
  await arrived(reader, /\/auth\/sign-in/);
  expect(await sameDocument(reader)).toBe(false);
  expect(await present(reader)).toEqual(none);
  await reader.context().close();

  // The admin's side: from the tab to the modlog it links to, and back.
  await gotoHydrated(page, '/admin/custom-code');
  await mark(page);
  await page.getByRole('form', { name: 'CSS', exact: true }).getByRole('link', { name: 'Modlog' }).click();
  await arrived(page, /\/modlog/);
  expect(await sameDocument(page)).toBe(false);
  expect(await present(page)).toEqual(all);
});

test('past 256 KB a field says so: in the browser before posting, and from the server', async () => {
  await gotoHydrated(page, '/admin/custom-code');
  const form = page.getByRole('form', { name: 'CSS', exact: true });
  const big = `/* ${'x'.repeat(256 * 1024)} */`;
  await form.getByRole('textbox').fill(big);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('This is larger than 256 KB. Nothing was saved.')).toBeVisible();
  // Nothing posted, and what was typed is still there to fix.
  expect(new URL(page.url()).search).toBe('');
  await expect(form.getByRole('textbox')).toHaveValue(big);

  // Without the browser's check (form.submit() skips the submit handler, as a browser without scripts posts): the
  // server refuses it and says so at the field, which shows what is stored.
  await form.evaluate((element: HTMLFormElement) => element.submit());
  await landed(page, /\/admin\/custom-code\?error=custom_code\.too_large&field=css/);
  await expect(
    page.getByRole('form', { name: 'CSS', exact: true }).getByText('This is larger than 256 KB. Nothing was saved.'),
  ).toBeVisible();
  await expect(page.getByRole('form', { name: 'CSS', exact: true }).getByRole('textbox')).toHaveValue(css);
});

test('a moderator sees no Custom code tab', async ({ browser }) => {
  const moderator = await signedIn(browser, seeded.moderator);
  await gotoHydrated(moderator, '/admin/reports');
  const tabs = moderator.getByRole('navigation', { name: 'Admin sections' });
  await expect(tabs.getByRole('link', { name: 'Reports' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Custom code' })).toHaveCount(0);
  const denied = await moderator.goto('/admin/custom-code');
  expect(denied?.status()).toBe(403);
  await expect(moderator.getByRole('textbox')).toHaveCount(0);
  await moderator.context().close();
});

test('anyone who reads the modlog sees each change; its before and after only an admin, on the entry', async ({ browser }) => {
  // The admin's modlog: each change names its field, a public row; the entry shows the text before and after.
  await gotoHydrated(page, '/modlog?action=site');
  const row = page.getByTestId('modlog-entry').filter({ hasText: 'Changed the custom CSS' }).first();
  await expect(row).toBeVisible();
  await expect(row.getByText('[mods only]')).toHaveCount(0);
  await expect(page.getByTestId('modlog-entry').filter({ hasText: 'Changed the custom header' }).first()).toBeVisible();
  await row.getByRole('link', { name: 'Before and after' }).click();
  await arrived(page, /\/modlog\?entry=/);
  const entry = new URL(page.url()).searchParams.get('entry') ?? '';
  // Before, the field was empty; after, the CSS as saved.
  await expect(page.getByTestId('modlog-entry').getByText('Empty', { exact: true })).toBeVisible();
  await expect(page.getByTestId('modlog-entry').locator('.modlog-code')).toHaveText([css]);

  // A signed-out visitor, a member, and a moderator who is no admin: the row with its label, the admin who made it
  // and the time, in the list and on the entry, and nothing of the code.
  const readers = [
    ['visitor', await visitor(browser)],
    ['member', await signedIn(browser, seeded.member)],
    ['moderator', await signedIn(browser, seeded.moderator)],
  ] as const;
  for (const [who, reader] of readers) {
    for (const path of ['/modlog?action=site', `/modlog?entry=${entry}`]) {
      await gotoHydrated(reader, path);
      const shown = reader.getByTestId('modlog-entry').filter({ hasText: 'Changed the custom CSS' }).first();
      await expect(shown, `${who} ${path}`).toBeVisible();
      await expect(shown, `${who} ${path}`).toContainText(`@${seeded.admin.name}`);
      await expect(shown.locator('time'), `${who} ${path}`).toBeVisible();
      await expect(shown.getByText('[mods only]'), `${who} ${path}`).toHaveCount(0);
      await expect(reader.getByText('Before and after'), `${who} ${path}`).toHaveCount(0);
      await expect(reader.locator('.modlog-code'), `${who} ${path}`).toHaveCount(0);
      // Nor in the page's data: the served page carries the code itself, once; without that, none of it is left.
      const html = (await (await reader.request.get(path)).text())
        .replace(`<style id="pb-custom-css">${css}</style>`, '')
        .replace(header, '')
        .replace(footer, '');
      for (const mark of ['pb-e2e-custom', 'pb-e2e-never', '__pbHeader', '__pbFooter', 'pb-e2e-footer'])
        expect(html, `${who} ${path}`).not.toContain(mark);
    }
    await reader.context().close();
  }
});
