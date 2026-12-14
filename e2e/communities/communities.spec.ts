import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { expectAccessible, freshTotp, landed, signIn } from '../auth/support.ts';
import { gotoHydrated, recordConsole } from '../support/route-marker.ts';

// Lane COMM end to end, on the built server and the lane database: the NSFW gate (signed out,
// undeclared, under 16, Hide NSFW on, Show once and Show always), the community page for each
// viewer and state, and the community form. The seed (testing/seed-comm.ts) holds a secret string
// in everything a flagged community must not leak. The steps share seeded data, so they run in order.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

type Community = { id: string; handle: string };
type Seed = {
  password: string;
  suffix: string;
  secret: string;
  admin: { name: string; totpSecret: string };
  people: { moderator: string; member: string; declared: string; undeclared: string; young: string; banned: string };
  communities: {
    open: Community;
    restricted: Community;
    empty: Community;
    quiet: Community;
    nsfw: Community;
    nsfwOther: Community;
    remote: Community & { host: string };
  };
  posts: { plain: string; flaggedInOpen: string; inNsfw: string; inNsfwOther: string; remote: string };
};

const root = join(import.meta.dirname, '../..');
let seed: Seed;
test.beforeAll(() => {
  seed = JSON.parse(execFileSync('node', ['packages/core/src/testing/seed-comm.ts', 'e2e'], { cwd: root, encoding: 'utf8' })) as Seed;
});

const community = (handle: string) => `/c/${handle}`;

/** The value of one fact in the community header's stats (a FactList), by its label. */
const stat = (page: Page, label: string) =>
  page
    .locator('.cm-stats .pb-facts__item')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
    .locator('dd');

async function signedIn(page: Page, name: string) {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${name}`, seed.password);
  await landed(page, '/');
}

async function signedInAdmin(page: Page) {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${seed.admin.name}`, seed.password);
  await landed(page, /\/auth\/two-factor/);
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await freshTotp(seed.admin.totpSecret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await landed(page, '/');
}

let adminState: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;

/** A page signed in as the admin. Signing in spends a two-factor code and a 30 second step, so it happens once and every test borrows the session. */
async function adminPage(browser: Browser, options: { locale?: string; javaScriptEnabled?: boolean } = {}) {
  if (!adminState) {
    const context = await browser.newContext({ locale: 'en-US' });
    await signedInAdmin(await context.newPage());
    adminState = await context.storageState();
    await context.close();
  }
  return (await browser.newContext({ storageState: adminState, ...options })).newPage();
}

/** The server-rendered HTML a page (and its session) receives, before any script runs. */
async function html(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: 'commit' });
  if (!response) throw new Error('no response');
  return { status: response.status(), text: await response.text(), headers: response.headers() };
}

/** A fresh browser context that keeps the persistent cookies of `page`'s and loses the session ones: a browser that was closed and reopened. */
async function restarted(page: Page, browser: Browser) {
  const state = await page.context().storageState();
  const context = await browser.newContext({ storageState: { ...state, cookies: state.cookies.filter(({ expires }) => expires !== -1) } });
  return context.newPage();
}

const declaredRow = (name: string) =>
  (
    JSON.parse(execFileSync('node', ['packages/core/src/testing/seed-comm.ts', 'declared', name], { cwd: root, encoding: 'utf8' })) as {
      declared: boolean;
    }
  ).declared;

/** Fills and sends the form once its page has hydrated: a refused date comes back as a new page, by a plain post. */
async function declare(page: Page, day: string, month: string, year: string) {
  await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await page.getByLabel('Day').fill(day);
  await page.getByLabel('Month').selectOption(month);
  await page.getByLabel('Year').fill(year);
  await page.getByRole('button', { name: 'Declare and continue' }).click();
}

test.describe('the NSFW gate', () => {
  test('a signed-out viewer of a flagged community gets a 200 gate with nothing of the community, noindex and no-store', async ({
    page,
  }) => {
    const { handle } = seed.communities.nsfw;
    const { status, text, headers } = await html(page, community(handle));
    expect(status).toBe(200);
    expect(text).not.toContain(seed.secret);
    expect(text).toContain('This community is NSFW');
    expect(text).toContain(`/auth/sign-in?redirect=${encodeURIComponent(community(handle))}`);
    expect(text).toContain('name="robots" content="noindex"');
    expect(headers['x-robots-tag']).toBe('noindex');
    expect(headers['cache-control']).toBe('private, no-store');
    await gotoHydrated(page, community(handle));
    await expect(page.locator('#pb-main').getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign up with an invite' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(seed.secret);
    await expectAccessible(page);
    // The post in it is gated the same way, and the permalink with it.
    const post = await html(page, `/post/${seed.posts.inNsfw}`);
    expect([post.status, post.text.includes(seed.secret), post.text.includes('This post is NSFW')]).toEqual([200, false, true]);
  });

  test('a viewer under 16 saves nothing, is blocked for 24 hours and sees no form on a retry', async ({ page, context }) => {
    await signedIn(page, seed.people.young);
    await gotoHydrated(page, community(seed.communities.nsfw.handle));
    await expect(page.getByRole('heading', { name: 'Declare that you are 16 or older' })).toBeVisible();
    await declare(page, '1', '1', String(new Date().getUTCFullYear() - 10));
    await expect(page.getByRole('heading', { name: "You can't view NSFW content" })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(seed.secret);
    expect(declaredRow(seed.people.young)).toBe(false);
    const cookie = (await context.cookies()).find(({ name }) => name === 'peblish.age_gate');
    expect(cookie?.httpOnly).toBe(true);
    await gotoHydrated(page, community(seed.communities.nsfw.handle));
    await expect(page.getByLabel('Day')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: "You can't view NSFW content" })).toBeVisible();
    await expectAccessible(page);
  });

  test("before declaring, an empty day or year is explained under its box, in the page's language, and the three boxes stay in line", async ({
    browser,
  }) => {
    const signing = await (await browser.newContext({ locale: 'en-US' })).newPage();
    await signedIn(signing, seed.people.undeclared);
    const storageState = await signing.context().storageState();
    await signing.context().close();
    for (const [locale, day, month, year, submit, words] of [
      ['en-US', 'Day', 'Month', 'Year', 'Declare and continue', 'Fill in this field.'],
      ['de-DE', 'Tag', 'Monat', 'Jahr', 'Erklären und weiter', 'Fülle dieses Feld aus.'],
    ] as const) {
      const context = await browser.newContext({ locale, storageState });
      const page = await context.newPage();
      await gotoHydrated(page, community(seed.communities.nsfw.handle));
      const boxes = [
        page.getByRole('textbox', { name: day }),
        page.getByRole('combobox', { name: month }),
        page.getByRole('textbox', { name: year }),
      ];
      await boxes[0]!.fill('3');
      await page.getByRole('button', { name: submit }).click();
      await expect(boxes[2]!).toHaveAccessibleDescription(words);
      const tops = await Promise.all(boxes.map(async (box) => (await box.boundingBox())?.y));
      expect(new Set(tops).size).toBe(1);
      await context.close();
    }
  });

  test('declaring 16 or older, a viewer lands on Hide NSFW is on; a false date is refused in place', async ({ page }) => {
    await signedIn(page, seed.people.undeclared);
    await gotoHydrated(page, community(seed.communities.nsfw.handle));
    await declare(page, '31', '2', '1990');
    await expect(page.getByRole('alert')).toHaveText('Enter a real date of birth.');
    expect(declaredRow(seed.people.undeclared)).toBe(false);
    await declare(page, '15', '6', '1990');
    await expect(page.getByRole('heading', { name: 'Hide NSFW is on' })).toBeVisible();
    await expect(page).toHaveURL(community(seed.communities.nsfw.handle));
    expect(declaredRow(seed.people.undeclared)).toBe(true);
    expect(await html(page, community(seed.communities.nsfw.handle))).toMatchObject({ status: 200 });
  });

  test('Hide NSFW is on by default; Show once opens one community and its posts until the browser closes', async ({ page, browser }) => {
    await signedIn(page, seed.people.declared);
    const { nsfw, nsfwOther } = seed.communities;
    const gated = await html(page, community(nsfw.handle));
    expect(gated.text).not.toContain(seed.secret);
    expect(gated.text).toContain('Hide NSFW is on');
    await gotoHydrated(page, community(nsfw.handle));
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Show once' }).click();
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await expect(page.getByRole('heading', { name: `${seed.secret} name` })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide NSFW' })).toBeVisible();
    // The Hide NSFW form sits beside the address line and hydrates cleanly.
    const log = recordConsole(page);
    await gotoHydrated(page, community(nsfw.handle));
    expect(log.hydrationProblems()).toEqual([]);
    // A flagged post in that community opens; another flagged community and its post stay hidden.
    expect((await html(page, `/post/${seed.posts.inNsfw}`)).text).toContain(`${seed.secret} nsfw post`);
    expect((await html(page, community(nsfwOther.handle))).text).not.toContain(seed.secret);
    expect((await html(page, `/post/${seed.posts.inNsfwOther}`)).text).not.toContain(seed.secret);
    // A flagged post in a plain community needs that community's own Show once.
    expect((await html(page, `/post/${seed.posts.flaggedInOpen}`)).text).not.toContain(seed.secret);
    // Show once lasts until the browser closes.
    const reopened = await restarted(page, browser);
    expect((await html(reopened, community(nsfw.handle))).text).not.toContain(seed.secret);
    await reopened.context().close();
    // Hide NSFW closes it again.
    await page.goto(community(nsfw.handle));
    await page.getByRole('button', { name: 'Hide NSFW' }).click();
    await expect(page.getByRole('heading', { name: 'Hide NSFW is on' })).toBeVisible();
  });

  test('Show always survives a closed browser; Hide NSFW reverses it', async ({ page, browser }) => {
    await signedIn(page, seed.people.declared);
    const { nsfw, nsfwOther } = seed.communities;
    await gotoHydrated(page, community(nsfw.handle));
    await page.getByRole('button', { name: 'Show always' }).click();
    await expect(page.getByRole('heading', { name: `${seed.secret} name` })).toBeVisible();
    const reopened = await restarted(page, browser);
    expect((await html(reopened, community(nsfwOther.handle))).text).toContain(`${seed.secret} other`);
    expect((await html(reopened, `/post/${seed.posts.flaggedInOpen}`)).text).toContain(`${seed.secret} flagged post`);
    await reopened.getByRole('button', { name: 'Hide NSFW' }).click();
    await expect(reopened.getByRole('heading', { name: 'Hide NSFW is on' })).toBeVisible();
    await reopened.context().close();
  });
});

test.describe('the community page', () => {
  test('a local community for a member: header, counts held here, feed, sidebar, rules and hydration', async ({ page }) => {
    const log = recordConsole(page);
    // Wide enough for the rail, which holds the charter.
    await page.setViewportSize({ width: 1440, height: 900 });
    await signedIn(page, seed.people.member);
    const { handle } = seed.communities.open;
    const response = await page.goto(community(handle), { waitUntil: 'commit' });
    expect(response?.headers()['cache-control']).toBe('private, no-store');
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Open ${seed.suffix}`);
    await expect(stat(page, 'Posts')).toHaveText('3');
    await expect(stat(page, 'Subscribers')).toBeVisible();
    await expect(page.getByRole('link', { name: `Plain post ${seed.suffix}` })).toBeVisible();
    const rail = page.getByRole('complementary', { name: `About Open ${seed.suffix}` });
    await expect(rail.getByRole('region', { name: 'About' })).toContainText('A friendly place');
    await expect(page.locator('.cm-rules > li')).toContainText(['Be civil', 'Stay on topic']);
    await expect(page.locator('.cm-mods')).toContainText('local');
    await expect(rail.getByRole('link', { name: 'Modlog for this community' })).toHaveAttribute('href', /\/modlog\?community=/);
    await page.waitForLoadState('networkidle');
    expect(log.hydrationProblems()).toEqual([]);
    await expectAccessible(page);
  });

  test('Join, Joined and leaving, hydrated and without JavaScript', async ({ page, browser }) => {
    await signedIn(page, seed.people.member);
    const { handle } = seed.communities.empty;
    await gotoHydrated(page, community(handle));
    await expect(page.getByRole('heading', { name: 'No posts yet' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Be the first to post' })).toHaveAttribute('href', `/submit?community=${handle}`);
    await page.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Joined' })).toBeVisible();
    await expect(stat(page, 'Subscribers')).toHaveText('1');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Joined' })).toBeVisible();
    await page.getByRole('button', { name: 'Joined' }).click();
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeVisible();

    // Without JavaScript: a plain form post and a 303 back.
    const plain = await (
      await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })
    ).newPage();
    await plain.goto(community(handle));
    await plain.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(plain.getByRole('button', { name: 'Joined' })).toBeVisible();
    await plain.getByRole('button', { name: 'Joined' }).click();
    await expect(plain.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
    await plain.context().close();
  });

  test('signed out, Join goes to sign-in and back; a banned viewer is told so', async ({ page }) => {
    const { handle } = seed.communities.open;
    await gotoHydrated(page, community(handle));
    await page.getByRole('button', { name: 'Join', exact: true }).click();
    await page.waitForURL(`**/auth/sign-in?redirect=${encodeURIComponent(community(handle))}`);
    await signedIn(page, seed.people.banned);
    await gotoHydrated(page, community(handle));
    await expect(page.locator('.cm-hero')).toContainText('You are banned from this community.');
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);
  });

  test('a remote community: the strip, every moderator state and Pending, which a click cancels', async ({ page }) => {
    // Axe reads colours mid-transition otherwise, as the Join button changes state.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // The moderators are in the rail, which shows from 1289px (side-state.ts WIDE_AT); Playwright's default window is 1280.
    await page.setViewportSize({ width: 1440, height: 900 });
    await signedIn(page, seed.people.member);
    const { remote } = seed.communities;
    await gotoHydrated(page, community(remote.handle));
    await expect(page.locator('.cm-strip')).toContainText(`Home server: ${remote.host}`);
    await expect(page.locator('.cm-strip')).toContainText('Local copy last refreshed');
    await expect(page.locator('.cm-strip').getByRole('link', { name: `Open on ${remote.host}` })).toBeVisible();
    const mods = page.locator('.cm-mods li');
    await expect(mods).toHaveCount(3);
    await expect(mods.nth(0)).toContainText('fresh, synced');
    await expect(mods.nth(1)).toContainText('stale, last seen');
    await expect(mods.nth(2)).toContainText('unknown');
    // As a feed row's author: one link each, holding the decorative avatar and named by the handle alone.
    for (const [index, name] of ['fresh', 'stale', 'unknown'].entries()) {
      const link = mods.nth(index).getByRole('link');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAccessibleName(`@${name}@${remote.host}`);
      await expect(link.locator('.muxui-avatar[aria-hidden="true"]')).toHaveCount(1);
    }
    await expect(stat(page, 'Posts held locally')).toHaveText('1');
    await page.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pending' })).toBeVisible();
    await page.getByRole('button', { name: 'Pending' }).click();
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
    await expectAccessible(page);
  });

  test('a restricted community says only its staff post, with no dead control, unless staff; no moderation for a member or signed out', async ({
    page,
  }) => {
    const { restricted } = seed.communities;
    await signedIn(page, seed.people.member);
    await gotoHydrated(page, community(restricted.handle));
    await expect(page.locator('.cm-start')).toHaveText('Posting is restricted to moderators');
    await expect(page.getByRole('link', { name: /^Create a post in / })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /post/i })).toHaveCount(0);
    // Neither the aside's Moderation panel nor, where the rail gives way, Mod tools; the charter's Modlog stays.
    for (const signedOut of [false, true]) {
      if (signedOut) await page.context().clearCookies();
      for (const width of [1440, 1000]) {
        await page.setViewportSize({ width, height: 900 });
        await gotoHydrated(page, community(restricted.handle));
        await expect(page.getByRole('region', { name: 'Moderation', includeHidden: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Mod tools', includeHidden: true })).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'Reports', includeHidden: true })).toHaveCount(0);
      }
      await gotoHydrated(page, `${community(restricted.handle)}?tab=about`);
      await expect(page.getByRole('link', { name: /modlog/i })).toHaveText(['Modlog for this community']);
    }
  });

  test("a moderator's links are the aside's Moderation panel at 1440, Mod tools where the rail gives way, with one Modlog", async ({
    browser,
  }) => {
    const { restricted, open, remote } = seed.communities;
    const moderator = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await signedIn(moderator, seed.people.moderator);
    await gotoHydrated(moderator, community(restricted.handle));
    await expect(moderator.getByRole('link', { name: /^Create a post in / })).toHaveAttribute(
      'href',
      `/submit?community=${restricted.handle}`,
    );
    const rail = moderator.getByRole('complementary', { name: `About Notices ${seed.suffix}` });
    await expect(rail.getByRole('heading').first()).toHaveText('Moderation');
    const panel = rail.getByRole('region', { name: 'Moderation' });
    await expect(panel.getByRole('link')).toHaveText(['Reports', 'Moderators', 'Edit community', 'Modlog']);
    await expect(panel.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', /\/admin\/reports\?community=/);
    await expect(panel.getByRole('link', { name: 'Edit community' })).toHaveAttribute('href', `/c/${restricted.handle}/edit`);
    await expect(panel.getByRole('link', { name: 'Modlog' })).toHaveAttribute('href', /\/modlog\?community=/);
    // One way to the modlog on the page: the panel's, in place of the charter's.
    await expect(moderator.getByRole('link', { name: /modlog/i })).toHaveCount(1);
    await expect(moderator.getByRole('button', { name: 'Mod tools' })).toBeHidden();
    await expect(moderator.getByTestId('community-moderate')).toHaveCount(0);

    // Where the rail gives way: the same four in the header's Mod tools, which navigate; the About tab's
    // charter leaves the panel to the menu.
    await moderator.setViewportSize({ width: 1000, height: 900 });
    await gotoHydrated(moderator, community(restricted.handle));
    await expect(rail).toBeHidden();
    const tools = moderator.getByRole('button', { name: 'Mod tools' });
    await tools.click();
    await expect(moderator.getByRole('menuitem')).toHaveText(['Reports', 'Moderators', 'Edit community', 'Modlog']);
    await moderator.getByRole('menuitem', { name: 'Modlog' }).click();
    await moderator.waitForURL(/\/modlog\?community=/);
    await gotoHydrated(moderator, `${community(restricted.handle)}?tab=about`);
    await expect(rail).toBeVisible();
    await expect(rail.getByRole('region', { name: 'Moderation' })).toBeHidden();
    await expect(moderator.getByRole('link', { name: /modlog/i })).toHaveCount(0);
    await tools.click();
    await moderator.getByRole('menuitem', { name: 'Edit community' }).click();
    await moderator.waitForURL(`**/c/${restricted.handle}/edit`);
    await expect(moderator.getByRole('heading', { level: 1 })).toHaveText('Edit community');

    // A moderator here holds no role in a remote community.
    await gotoHydrated(moderator, community(remote.handle));
    await expect(moderator.getByRole('button', { name: 'Mod tools', includeHidden: true })).toHaveCount(0);
    await moderator.context().close();

    // An admin moderates a remote copy too, though only a local community is edited here.
    const admin = await adminPage(browser);
    await admin.setViewportSize({ width: 1000, height: 900 });
    await gotoHydrated(admin, community(remote.handle));
    await admin.getByRole('button', { name: 'Mod tools' }).click();
    await expect(admin.getByRole('menuitem')).toHaveText(['Reports', 'Modlog']);
    await admin.keyboard.press('Escape');
    await gotoHydrated(admin, community(open.handle));
    await expect(admin.getByRole('button', { name: 'Mod tools' })).toBeVisible();
    await admin.context().close();
  });

  test('without JavaScript a moderator reaches each link once in place, beside the rail and on a phone', async ({ browser }) => {
    const { restricted } = seed.communities;
    const signed = await (await browser.newContext()).newPage();
    await signedIn(signed, seed.people.moderator);
    const plain = await (
      await browser.newContext({ javaScriptEnabled: false, storageState: await signed.context().storageState() })
    ).newPage();
    await signed.context().close();
    const names = ['Reports', 'Moderators', 'Edit community', 'Modlog'];
    for (const [width, path] of [
      [1440, community(restricted.handle)],
      [390, community(restricted.handle)],
      [390, `${community(restricted.handle)}?tab=about`],
    ] as const) {
      await plain.setViewportSize({ width, height: 900 });
      await plain.goto(path);
      // Beside the rail its panel holds them; where it gives way, the header does.
      const holder = width === 1440 ? plain.getByRole('region', { name: 'Moderation' }) : plain.getByTestId('community-moderate');
      await expect(holder.getByRole('link')).toHaveText(names);
      for (const name of names) await expect(plain.getByRole('link', { name, exact: true })).toHaveCount(1);
      await expect(plain.getByRole('link', { name: /modlog/i })).toHaveCount(1);
      await expect(plain.getByRole('button', { name: 'Mod tools' })).toHaveCount(0);
    }
    await plain.getByRole('link', { name: 'Edit community' }).click();
    await plain.waitForURL(`**/c/${restricted.handle}/edit`);
    await expect(plain.getByRole('heading', { level: 1 })).toHaveText('Edit community');
    await plain.setViewportSize({ width: 1440, height: 900 });
    await plain.goto(community(restricted.handle));
    await plain.getByRole('region', { name: 'Moderation' }).getByRole('link', { name: 'Reports' }).click();
    await plain.waitForURL(/\/admin\/reports\?community=/);
    await plain.context().close();
  });

  test('rule texts read without JavaScript', async ({ browser }) => {
    // In the rail; where it gives way, the About tab (below) holds them.
    const plain = await (await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } })).newPage();
    await plain.goto(community(seed.communities.open.handle));
    await expect(plain.locator('.cm-rules > li').first()).toContainText('Be civil');
    await expect(plain.getByText('No harassment.')).toBeVisible();
    await plain.context().close();
  });

  test('without JavaScript a pending join to a remote community is cancelled with a plain form post', async ({ page, browser }) => {
    await signedIn(page, seed.people.member);
    const plain = await (
      await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })
    ).newPage();
    await plain.goto(community(seed.communities.remote.handle));
    await plain.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(plain.getByRole('button', { name: 'Pending' })).toBeVisible();
    await plain.getByRole('button', { name: 'Pending' }).click();
    await expect(plain.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
    await plain.context().close();
  });

  test("Top applies its period to the community's posts, by plain links", async ({ page }) => {
    const { handle } = seed.communities.open;
    await gotoHydrated(page, community(handle));
    const posts = page.locator('.cm-posts');
    await expect(posts.getByRole('link', { name: `Older post ${seed.suffix}` })).toBeVisible();
    await posts.getByRole('link', { name: 'Top', exact: true }).click();
    await page.waitForURL(/[?&]sort=top/);
    // Day is Top's default period, so the address leaves it out.
    await expect(posts.getByRole('link', { name: 'Day', exact: true })).toHaveAttribute('aria-current', 'page');
    // Two days old: outside Top of the day, inside Top of the week.
    await expect(posts.getByRole('link', { name: `Plain post ${seed.suffix}` })).toBeVisible();
    await expect(posts.getByRole('link', { name: `Older post ${seed.suffix}` })).toHaveCount(0);
    await posts.getByRole('link', { name: 'Week', exact: true }).click();
    await page.waitForURL(/[?&]period=week/);
    await expect(posts.getByRole('link', { name: `Older post ${seed.suffix}` })).toBeVisible();
  });

  test('where the rail gives way, Posts and About are link tabs; About shows the charter in place of the posts, without JavaScript too', async ({
    page,
    browser,
  }) => {
    const { handle } = seed.communities.open;
    // The charter is the rail, once in the page: beside a wide page, and on a narrower page's About tab, in the
    // page's flow after the page's main.
    const charter = (on: Page) => on.getByRole('complementary', { name: `About Open ${seed.suffix}` });
    const afterMain = (on: Page) =>
      charter(on).evaluate((rail) => {
        const main = document.querySelector('#pb-main main');
        return !!main && !main.contains(rail) && !!(main.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
    for (const width of [1440, 1000]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoHydrated(page, community(handle));
      const tabs = page.getByRole('navigation', { name: 'Posts and about' });
      // One list of posts at every width.
      await expect(page.locator('.feed-list')).toHaveCount(1);
      if (width === 1440) {
        await expect(tabs).toBeHidden();
        // Beside the rail, an About address still shows the posts and one charter, the rail's.
        await gotoHydrated(page, `${community(handle)}?tab=about`);
        await expect(page.locator('.cm-posts')).toBeVisible();
        await expect(charter(page)).toBeVisible();
        await expect(page.getByRole('region', { name: 'Rules', includeHidden: true })).toHaveCount(1);
        continue;
      }
      await expect(charter(page)).toBeHidden();
      await tabs.getByRole('link', { name: 'About' }).click();
      await page.waitForURL(/[?&]tab=about/);
      const about = charter(page);
      await expect(about).toBeVisible();
      expect(await afterMain(page)).toBe(true);
      await expect(page.getByRole('region', { name: 'Rules', includeHidden: true })).toHaveCount(1);
      await expect(about.getByRole('region', { name: 'Rules' })).toContainText('Be civil');
      await expect(page.locator('.cm-posts')).toBeHidden();
      await expect(tabs.getByRole('link', { name: 'About' })).toHaveAttribute('aria-current', 'page');
      await tabs.getByRole('link', { name: 'Posts' }).click();
      await expect(page.locator('.cm-posts')).toBeVisible();
    }

    const plain = await (await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1000, height: 900 } })).newPage();
    await plain.goto(community(handle));
    await plain.getByRole('navigation', { name: 'Posts and about' }).getByRole('link', { name: 'About' }).click();
    await plain.waitForURL(/[?&]tab=about/);
    await expect(charter(plain).getByText('No harassment.')).toBeVisible();
    expect(await afterMain(plain)).toBe(true);
    await plain.context().close();
  });

  test('on a phone Join, the way to post and the tabs are 44px targets', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signedIn(page, seed.people.member);
    await gotoHydrated(page, community(seed.communities.open.handle));
    const controls = [
      page.locator('.cm-join').getByRole('button').first(),
      page.getByRole('link', { name: /^Create a post in / }),
      page.getByRole('navigation', { name: 'Posts and about' }).getByRole('link', { name: 'About' }),
    ];
    for (const control of controls) {
      const box = await control.boundingBox();
      expect(Math.round(Math.min(box!.width, box!.height))).toBeGreaterThanOrEqual(44);
    }
  });

  test('unknown, and noindex only when the community says so', async ({ page }) => {
    const missing = await html(page, '/c/nobody_here');
    expect(missing.status).toBe(404);
    const remote = await html(page, '/c/lab@nowhere.test');
    expect(remote.status).toBe(404);
    expect(remote.text).toContain('/resolve?q=');
    expect((await html(page, community(seed.communities.open.handle))).text).not.toContain('name="robots"');
    expect((await html(page, community(seed.communities.quiet.handle))).text).toContain('name="robots" content="noindex"');
  });
});

test.describe('the community form', () => {
  test('a member is refused in place with a 403, and signed out goes to sign-in', async ({ page, context }) => {
    await signedIn(page, seed.people.member);
    const refused = await html(page, '/c/new');
    expect(refused.status).toBe(403);
    expect(refused.text).toContain('Only site admins can create communities.');
    const edit = await html(page, `/c/${seed.communities.restricted.handle}/edit`);
    expect(edit.status).toBe(403);
    expect(edit.text).toContain('Only the owners, the moderators and site admins can edit this community.');
    const remote = await html(page, `/c/${seed.communities.remote.handle}/edit`);
    expect([remote.status, remote.text.includes('This community lives on another server.')]).toEqual([403, true]);
    await context.clearCookies();
    await page.goto('/c/new');
    await page.waitForURL('**/auth/sign-in?redirect=%2Fc%2Fnew');
  });

  test('the admin creates a community: field problems show in place and keep what was typed, then a 303 to the page', async ({
    browser,
  }) => {
    const page = await adminPage(browser);
    // The directory offers the form to an admin.
    await gotoHydrated(page, '/communities');
    await page.getByRole('link', { name: 'New community' }).click();
    await page.waitForURL('**/c/new');
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New community');
    await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link')).toHaveText([
      'Basics',
      'Rules',
      'Content and posting',
      'Visibility',
    ]);
    // Members may not create communities in this world (communities.member_create is off), so the save bar says so.
    await expect(page.locator('.cm-savebar').getByText('Admin only')).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel('Name', { exact: true }).fill('bad name');
    await page.getByLabel('Title').fill('A new place');
    await page.locator('textarea[name="description"]').fill('x'.repeat(10_001));
    await page.getByRole('button', { name: 'Create community' }).click();
    await expect(page.getByText('Some fields need a change.')).toBeVisible();
    await expect(page.getByText('The description is longer than 10,000 characters.')).toBeVisible();
    await expect(page.getByText('Use letters, numbers and underscores, 50 at most.')).toBeVisible();
    await expect(page.getByLabel('Title')).toHaveValue('A new place');

    const name = `made_${seed.suffix}`;
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.locator('textarea[name="description"]').fill('A **fresh** sidebar.');
    await page.getByRole('textbox', { name: 'Rule 1', exact: true }).fill('Be kind');
    await page.getByRole('button', { name: 'Add rule' }).click();
    await page.getByRole('textbox', { name: 'Rule 2', exact: true }).fill('No spam');
    await page.getByRole('button', { name: 'Move rule 2 up' }).click();
    await expect(page.getByText('2 of 15.')).toBeVisible();
    await page.getByText('German', { exact: true }).click();
    await page.getByText('Posting restricted to moderators', { exact: true }).click();
    await page.getByRole('button', { name: 'Create community' }).click();
    await page.waitForURL(`**${community(name)}`);
    await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('A new place');
    await expect(page.locator('.cm-rules > li')).toHaveText(['No spam', 'Be kind']);
    await expect(page.locator('.pb-rail')).toContainText('fresh');
    await expect(page.locator('.pb-rail')).toContainText('German');
    // A site admin posts in a restricted community; the header still says it is restricted.
    await expect(page.locator('.cm-address')).toContainText('Only moderators can post here');
  });

  test('a duplicate name without JavaScript comes back as ?error=name.taken and loses what was typed', async ({ browser }) => {
    const plain = await adminPage(browser, { javaScriptEnabled: false });
    await plain.goto('/c/new');
    await plain.getByLabel('Name', { exact: true }).fill(seed.communities.open.handle);
    await plain.getByLabel('Title').fill('Typed and lost');
    await plain.getByRole('button', { name: 'Create community' }).click();
    await plain.waitForURL('**/c/new?error=name.taken');
    await expect(plain.getByText('A person or a community already has this name.')).toBeVisible();
    await expect(plain.getByLabel('Title')).toHaveValue('');
    await plain.context().close();
  });

  test("a moderator's edit persists; the name is fixed and the modlog sentence is there", async ({ page }) => {
    const { restricted } = seed.communities;
    await signedIn(page, seed.people.moderator);
    await gotoHydrated(page, `/c/${restricted.handle}/edit`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit community');
    await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
    await expect(page.getByText('cannot be changed')).toBeVisible();
    await expect(page.getByText('Edits are logged in the modlog with your handle and the fields you changed.')).toBeVisible();
    await expect(page.getByLabel('Title')).toHaveValue(`Notices ${seed.suffix}`);
    await expect(page.getByRole('checkbox', { name: 'Posting restricted to moderators' })).toBeChecked();
    await page.getByLabel('Title').fill('Renamed notices');
    await page.getByRole('textbox', { name: 'Rule 1', exact: true }).fill('Read first');
    await page.getByText('Posting restricted to moderators', { exact: true }).click();
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForURL(`**${community(restricted.handle)}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Renamed notices');
    await expect(page.getByRole('link', { name: 'Create a post in Renamed notices' })).toBeVisible();
    await expect(page.locator('.cm-rules > li')).toHaveText(['Read first']);
    await gotoHydrated(page, `/c/${restricted.handle}/edit`);
    await expect(page.getByLabel('Title')).toHaveValue('Renamed notices');
    await expect(page.getByRole('checkbox', { name: 'Posting restricted to moderators' })).not.toBeChecked();
  });

  test("a moderator's edit without JavaScript is a plain form post and a 303 to the page", async ({ page, browser }) => {
    const { restricted } = seed.communities;
    await signedIn(page, seed.people.moderator);
    const plain = await (
      await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })
    ).newPage();
    await plain.goto(`/c/${restricted.handle}/edit`);
    await plain.getByLabel('Title').fill('Edited without script');
    await plain.getByRole('textbox', { name: 'Rule 1', exact: true }).fill('Plain rule');
    await plain.getByRole('button', { name: 'Save changes' }).click();
    await plain.waitForURL(`**${community(restricted.handle)}`);
    await expect(plain.getByRole('heading', { level: 1 })).toHaveText('Edited without script');
    await expect(plain.locator('.cm-rules > li')).toHaveText(['Plain rule']);
    await plain.context().close();
  });
});

test.describe('a German browser', () => {
  test.use({ locale: 'de-DE' });

  test('the community page speaks German and passes axe', async ({ page }) => {
    const log = recordConsole(page);
    await gotoHydrated(page, community(seed.communities.open.handle));
    await expect(page.getByRole('button', { name: 'Beitreten' })).toBeVisible();
    // Signed out: the count is of the posts this viewer is shown, so the open community's flagged post is not in it.
    await expect(stat(page, 'Beiträge')).toHaveText('2');
    await page.waitForLoadState('networkidle');
    expect(log.hydrationProblems()).toEqual([]);
    await expectAccessible(page);
  });

  test('the community form speaks German and passes axe', async ({ browser }) => {
    const page = await adminPage(browser, { locale: 'de-DE' });
    await gotoHydrated(page, '/c/new');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Neue Community');
    await expect(page.getByRole('button', { name: 'Community anlegen' })).toBeVisible();
    await expectAccessible(page);
  });

  test('the gate speaks German', async ({ page }) => {
    await gotoHydrated(page, community(seed.communities.nsfw.handle));
    await expect(page.getByRole('heading', { name: 'Diese Community ist NSFW' })).toBeVisible();
    await expectAccessible(page);
  });
});
