import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The hover cards on a feed row's community and author, the post page's byline and a comment's author: resting the pointer
// or focusing the name by keyboard opens a card after Mux's delay, the pointer can move onto it, Escape
// closes it; Join (Pending for a remote community), Copy link and Block work from it; signed out it
// offers Sign in to join as a button; a phone and a browser without scripts keep the plain link; and
// the words are German for a German reader. Invented people and communities (seed-cards.ts).
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

type Seed = {
  password: string;
  people: { viewer: string; moderator: string; juniper: string; wren: string; pell: string };
  communities: { nighttrains: string; tidepools: string };
  posts: { vienna: string; pool: string; couchette: string };
  comments: { depot: string; lamp: string };
};

let seed: Seed;
test.beforeAll(() => {
  const out = execFileSync('node', ['packages/core/src/testing/seed-cards.ts', 'e2e'], {
    cwd: join(import.meta.dirname, '../..'),
    encoding: 'utf8',
  });
  seed = JSON.parse(out) as Seed;
});

const feed = '/?sort=new';
const row = (page: Page, post: string) => page.locator(`.feed-list > li[data-post="${post}"]`);
const communityName = (page: Page, post: string) => row(page, post).locator('.pb-post__community');
const authorName = (page: Page, post: string) => row(page, post).locator('.pb-post__author');
const card = (page: Page) => page.locator('.pb-name-card');
const byline = (page: Page) => page.locator('.post .pb-post__meta');
/** The post page's ban form for the couchette post's author, which a card's Ban opens. */
const banDialog = (page: Page) => page.getByRole('dialog', { name: `Ban @${seed.people.wren} from !${seed.communities.nighttrains}` });

/** The server function calls whose arguments name `handle`: the summaries the page asks for about that name. */
function requestsAbout(page: Page, handle: string) {
  const asked: string[] = [];
  page.on('request', (request) => {
    const url = decodeURIComponent(request.url());
    if (url.includes('/_serverFn/') && url.includes(`"${handle}"`)) asked.push(url);
  });
  return asked;
}

/**
 * Rests the pointer on `name`, coming from outside the list, once its card can open (its code loads after hydration).
 * The last stretch is in steps along the name's line, as a hand moves, and crosses no other link: one jump onto the
 * name could also enter an open card's safe area in that same move, which Mux UI 0.0.2 answers by keeping the open
 * card and closing the new one.
 */
async function rest(page: Page, name: Locator) {
  await expect(name).toHaveAttribute('aria-haspopup', 'dialog');
  await name.scrollIntoViewIfNeeded();
  await page.mouse.move(2, 2);
  const box = (await name.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x - 4, y);
  await page.mouse.move(box.x + box.width / 2, y, { steps: 8 });
}

/** Moves the pointer off the names and cards, to the empty foot of the rail, and waits for the card to close. */
async function away(page: Page) {
  await page.mouse.move(1250, 700, { steps: 5 });
  await expect(card(page)).toHaveCount(0);
}

/**
 * Waits for the card's opening transition to end. A click on Join (at the card's foot) during it can miss
 * its moving target, and Playwright then scrolls the page to retry, which takes the card from under the pointer.
 */
async function settled(dialog: Locator) {
  await expect.poll(() => dialog.evaluate((element) => element.getAnimations().length)).toBe(0);
}

/** `control` lies along the card's foot: as wide as the card's content and below everything else in it. */
async function atFoot(dialog: Locator, control: Locator) {
  const box = (await control.boundingBox())!;
  const body = (await dialog.locator('.pb-name-card__body').first().boundingBox())!;
  expect(Math.abs(box.width - body.width)).toBeLessThan(1);
  expect(Math.abs(box.x - body.x)).toBeLessThan(1);
  expect(Math.abs(box.y + box.height - (body.y + body.height))).toBeLessThan(1);
}

/** Opens the card's menu and picks `item`. */
async function choose(page: Page, item: string) {
  await card(page).getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function signedIn(page: Page, name: string) {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${name}`, seed.password);
  await landed(page, '/');
  await gotoHydrated(page, feed);
}

async function context(browser: Browser, options: Parameters<Browser['newContext']>[0] = {}) {
  return browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'en-US', ...options });
}

test('signed out: the card opens after the delay, the pointer can move onto it, and it offers Sign in to join as a button', async ({
  page,
}) => {
  await gotoHydrated(page, feed);
  const name = communityName(page, seed.posts.vienna);
  await expect(name).toHaveAttribute('aria-haspopup', 'dialog');
  await rest(page, name);
  await page.waitForTimeout(300);
  await expect(card(page)).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Night Trains');
  await expect(dialog).toContainText(`!${seed.communities.nighttrains}@`);
  await expect(dialog).toContainText('Sleeper routes');
  await expect(dialog.getByRole('button', { name: 'More actions' })).toHaveCount(0);

  // Onto the card, slowly, through the gap between the name and the card.
  const join = dialog.getByRole('link', { name: 'Sign in to join' });
  const box = (await join.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.waitForTimeout(500);
  await expect(dialog).toBeVisible();
  await expect(join).toHaveClass(/muxui-button/);
  await expect(join).toHaveAttribute('data-muxui-variant', 'primary');
  await atFoot(dialog, join);
  expect(new URL((await join.getAttribute('href'))!, 'http://x').searchParams.get('redirect')).toBe(feed);

  // Away from both, it closes.
  await away(page);
});

test('a comment’s author: a remote person’s card says the counts are this server’s', async ({ page }) => {
  await gotoHydrated(page, `/post/${seed.posts.vienna}`);
  const name = page.locator('.pb-comment__author', { hasText: `@${seed.people.pell.split('@')[0]}` });
  await rest(page, name);
  const dialog = page.getByRole('dialog', { name: `About @${seed.people.pell}` });
  await expect(dialog).toContainText('Pell Arden');
  await expect(dialog).toContainText('Harbour pilot');
  await expect(dialog).toContainText('Counts are what this server holds.');
});

test('signed in: focus opens the card, Tab moves into it, Escape closes it and puts focus back on the name', async ({ page }) => {
  await signedIn(page, seed.people.viewer);
  const name = communityName(page, seed.posts.vienna);
  // The element before the name, then Tab: React Aria opens a preview for keyboard focus only.
  await expect(name).toHaveAttribute('aria-haspopup', 'dialog');
  await name.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(name).toBeFocused();
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Join' })).toBeVisible();
  // The card's header link (its name and handle) comes first, then the menu across from it.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'More actions' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(name).toBeFocused();
  // Focus back on the name does not open it again.
  await page.waitForTimeout(1000);
  await expect(card(page)).toHaveCount(0);
});

test('Join from the card: Joined for a local community, Pending for a remote one', async ({ page }) => {
  await signedIn(page, seed.people.viewer);
  await rest(page, communityName(page, seed.posts.vienna));
  const local = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await settled(local);
  await atFoot(local, local.getByRole('button', { name: 'Join' }));
  await expect(local.getByRole('button', { name: 'Join' })).toHaveAttribute('data-muxui-variant', 'primary');
  await local.getByRole('button', { name: 'Join' }).click();
  await expect(local.locator('form')).toHaveAttribute('aria-busy', 'true');
  await expect(local.getByRole('button', { name: 'Joined, Leave this community' })).toBeVisible();
  await atFoot(local, local.getByRole('button', { name: 'Joined, Leave this community' }));

  await away(page);
  await rest(page, communityName(page, seed.posts.pool));
  const remote = page.getByRole('dialog', { name: `About !${seed.communities.tidepools}` });
  await expect(remote).toContainText('Subscribers here');
  await expect(remote).toContainText('local copy refreshed');
  await settled(remote);
  await remote.getByRole('button', { name: 'Join' }).click();
  await expect(remote.getByRole('button', { name: 'Pending, Cancel the request' })).toBeVisible();
  // Below the remote line, the card's last line.
  await atFoot(remote, remote.getByRole('button', { name: 'Pending, Cancel the request' }));

  // Opened again, the card shows the state it was left in.
  await away(page);
  await rest(page, communityName(page, seed.posts.pool));
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Pending, Cancel the request' })).toBeVisible();
});

test('a moderator’s menu: Copy link, Report, Block and Ban from the row’s community, which leads to the ban form', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signedIn(page, seed.people.moderator);
  await rest(page, authorName(page, seed.posts.couchette));
  const dialog = page.getByRole('dialog', { name: `About @${seed.people.wren}` });
  await expect(dialog).toContainText('Wren Halloway');
  await choose(page, 'Copy link');
  await expect(dialog.getByRole('status')).toHaveText('Link copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(`/u/${seed.people.wren}`, page.url()).href);

  await dialog.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Copy link', 'Report', 'Block', `Ban from !${seed.communities.nighttrains}`]);
  await page.getByRole('menuitem', { name: `Ban from !${seed.communities.nighttrains}` }).click();
  await page.waitForURL(new RegExp(`/post/${seed.posts.couchette}\\?modFor=ban`));
  await expect(banDialog(page)).toBeVisible();
  await expect(banDialog(page).getByRole('button', { name: 'Ban', exact: true })).toBeInViewport();
});

test('Ban from a comment’s author leads to the ban form on the comment’s own page, which has cards too, and from the byline to the post’s, in view', async ({
  page,
}) => {
  await signedIn(page, seed.people.moderator);
  await gotoHydrated(page, `/post/${seed.posts.vienna}`);
  await rest(page, page.locator(`#comment-${seed.comments.lamp} .pb-comment__author`).first());
  await expect(page.getByRole('dialog', { name: `About @${seed.people.pell}` })).toContainText('Pell Arden');
  await choose(page, `Ban from !${seed.communities.nighttrains}`);
  await page.waitForURL(new RegExp(`/post/${seed.posts.vienna}/comments/${seed.comments.lamp}\\?modFor=ban`));
  // There, as from its aside's Ban author, the comment's ban dialog.
  const ban = page.getByRole('dialog', { name: `Ban @${seed.people.pell} from !${seed.communities.nighttrains}` });
  await expect(ban.getByRole('button', { name: 'Ban', exact: true })).toBeInViewport();
  await ban.getByRole('button', { name: 'Cancel' }).click();
  await expect(ban).toHaveCount(0);
  // The comment's own page has cards too.
  await rest(page, page.locator(`#comment-${seed.comments.lamp} .pb-comment__author`).first());
  await expect(page.getByRole('dialog', { name: `About @${seed.people.pell}` })).toContainText('Pell Arden');
  await away(page);

  // The byline's author, on the page they are already on: the address changes and the post's ban form comes into view.
  await gotoHydrated(page, `/post/${seed.posts.couchette}`);
  await rest(page, byline(page).locator('.pb-post__author'));
  await choose(page, `Ban from !${seed.communities.nighttrains}`);
  await page.waitForURL(new RegExp(`/post/${seed.posts.couchette}\\?modFor=ban`));
  await expect(banDialog(page)).toBeVisible();
  // Cancelled, the same Ban from the card opens it again.
  await banDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(banDialog(page)).toHaveCount(0);
  await rest(page, byline(page).locator('.pb-post__author'));
  await choose(page, `Ban from !${seed.communities.nighttrains}`);
  await expect(banDialog(page)).toBeVisible();
});

test('Report from a card opens the report dialog for that person, outside the card, which has closed', async ({ page }) => {
  await signedIn(page, seed.people.viewer);
  await rest(page, authorName(page, seed.posts.couchette));
  await expect(page.getByRole('dialog', { name: `About @${seed.people.wren}` })).toContainText('Wren Halloway');
  await choose(page, 'Report');
  const report = page.getByRole('dialog', { name: /^Report/ });
  await expect(report.getByRole('button', { name: 'Send report' })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await expect(report).toContainText(seed.people.wren);
  await report.getByRole('button', { name: 'Cancel' }).click();
  // The pointer stays where Cancel was, which may now be over another row's name: that card may open, this one does not.
  await expect(report).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: `About @${seed.people.wren}` })).toHaveCount(0);
});

test('Block from the card: the card closes and the person’s posts leave the feed, as after a Block on a page', async ({ page }) => {
  await signedIn(page, seed.people.viewer);
  await rest(page, authorName(page, seed.posts.couchette));
  await expect(page.getByRole('dialog', { name: `About @${seed.people.wren}` })).toContainText('Wren Halloway');
  await choose(page, 'Block');
  // The pointer stays where the menu was, which may now be over another row's name: that card is not this one.
  await expect(page.getByRole('dialog', { name: `About @${seed.people.wren}` })).toHaveCount(0);
  await expect(row(page, seed.posts.couchette)).toHaveCount(0);
  await expect(row(page, seed.posts.vienna)).toHaveCount(1);
});

test('the post page’s byline: both avatars, cards on hover and on keyboard focus, one summary per person in a community', async ({
  page,
}) => {
  const asked = requestsAbout(page, seed.people.juniper);
  await gotoHydrated(page, `/post/${seed.posts.vienna}`);
  // The avatars as a feed row's: decorative, inside the names' links, an initial without a picture.
  const community = byline(page).locator('.pb-post__community');
  const author = byline(page).locator('.pb-post__author');
  await expect(community.locator('.pb-post__avatar[aria-hidden="true"]')).toHaveText('N');
  await expect(author.locator('.pb-post__avatar[aria-hidden="true"]')).toHaveText('J');
  await expect(community).toHaveAccessibleName(`!${seed.communities.nighttrains}`);

  await rest(page, community);
  await expect(page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` })).toContainText('Night Trains');
  await away(page);

  // By keyboard: from the community's name, Tab to the author's.
  await community.focus();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(author).toBeFocused();
  const juniper = page.getByRole('dialog', { name: `About @${seed.people.juniper}` });
  await expect(juniper).toContainText('Juniper Vale');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  expect(asked).toHaveLength(1);

  // The same person on a comment of this post: the summary kept for the community, no second request.
  await rest(page, page.locator(`#comment-${seed.comments.depot} .pb-comment__author`).first());
  await expect(juniper).toContainText('Juniper Vale');
  expect(asked).toHaveLength(1);
});

test('a phone keeps the plain link: no card, and a tap opens the page', async ({ browser }) => {
  const phone = await context(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await phone.newPage();
  await gotoHydrated(page, feed);
  expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
  const name = communityName(page, seed.posts.vienna);
  await expect(name).not.toHaveAttribute('aria-haspopup', /.*/);
  await name.tap();
  await page.waitForURL(new RegExp(`/c/${seed.communities.nighttrains}$`));
  await expect(card(page)).toHaveCount(0);
  await phone.close();
});

test('without scripts the names are plain links, as before', async ({ browser }) => {
  const plain = await context(browser, { javaScriptEnabled: false });
  const page = await plain.newPage();
  await page.goto(feed);
  const name = communityName(page, seed.posts.vienna);
  await expect(name).toHaveAttribute('href', `/c/${seed.communities.nighttrains}`);
  await expect(name).not.toHaveAttribute('aria-haspopup', /.*/);
  await expect(authorName(page, seed.posts.vienna)).not.toHaveAttribute('aria-haspopup', /.*/);
  await plain.close();
});

test('German: the card is named and worded in German', async ({ browser }) => {
  const german = await context(browser, { locale: 'de-DE' });
  const page = await german.newPage();
  await gotoHydrated(page, feed);
  await rest(page, communityName(page, seed.posts.vienna));
  const dialog = page.getByRole('dialog', { name: `Über !${seed.communities.nighttrains}` });
  await expect(dialog).toContainText('Abonnenten');
  await expect(dialog).toContainText('Moderatoren');
  await expect(dialog.getByRole('link', { name: 'Zum Beitreten anmelden' })).toBeVisible();
  await away(page);
  await rest(page, authorName(page, seed.posts.vienna));
  await expect(page.getByRole('dialog', { name: `Über @${seed.people.juniper}` })).toContainText('Beigetreten');
  await german.close();
});
