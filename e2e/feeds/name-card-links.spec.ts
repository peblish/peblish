import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The links in the hover cards: a card's header (the picture, name and handle) leads to the community's or
// the person's page, and each of a community's moderators' pictures leads to their profile, with the
// handle in a tooltip on hover and keyboard focus. Pressing one opens the page and the card closes.
// Invented people and communities (seed-cards.ts), a fresh world per run.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

type Seed = {
  password: string;
  people: { viewer: string; juniper: string };
  communities: { nighttrains: string };
  posts: { vienna: string; couchette: string };
};

let seed: Seed;
test.beforeAll(() => {
  const out = execFileSync('node', ['packages/core/src/testing/seed-cards.ts', 'e2e'], {
    cwd: join(import.meta.dirname, '../..'),
    encoding: 'utf8',
  });
  seed = JSON.parse(out) as Seed;
});

// Home, newest first: the seed's rows are the newest posts there.
const feed = '/?sort=new';
const row = (page: Page, post = seed.posts.vienna) => page.locator(`.feed-list > li[data-post="${post}"]`);
const communityName = (page: Page) => row(page).locator('.pb-post__community');
const authorName = (page: Page, post?: string) => row(page, post).locator('.pb-post__author');
const card = (page: Page) => page.locator('.pb-name-card');
const header = (dialog: Locator) => dialog.locator('.pb-name-card__self');
const moderators = (dialog: Locator) => dialog.locator('.pb-name-card__mod');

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

/** Moves the pointer onto `target` in the card, slowly, so it crosses the gap between the name and the card. */
async function onto(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
}

/**
 * An author name the pointer can reach while a community's card is open: the first one on screen whose centre is
 * the name itself, not the card above it (on Home, with the welcome above the rows, that is often the first row's
 * own author; the rows below sit under the card). With its handle, from its /u/<handle> link, which names its card.
 */
async function uncoveredAuthor(page: Page) {
  const names = page.locator('.feed-list .pb-post__author');
  const index = await names.evaluateAll((all) =>
    all.findIndex((name) => {
      const box = name.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return box.width > 0 && box.top >= 0 && box.bottom <= window.innerHeight && hit !== null && name.contains(hit);
    }),
  );
  expect(index, 'an author name outside the open card').toBeGreaterThanOrEqual(0);
  const name = names.nth(index);
  return { name, handle: decodeURIComponent((await name.getAttribute('href'))!.replace(/^\/u\//, '')) };
}

/** Focuses `name` from the element before it, by keyboard: React Aria opens a preview for keyboard focus only. */
async function tabTo(page: Page, name: Locator) {
  await expect(name).toHaveAttribute('aria-haspopup', 'dialog');
  await name.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(name).toBeFocused();
}

test('a community card by keyboard: the header link, the menu, the moderators, then Join along the foot', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${seed.people.viewer}`, seed.password);
  await landed(page, '/');
  await gotoHydrated(page, feed);
  await tabTo(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  // The summary is in (the header link is there) before Tab moves into the card.
  await expect(header(dialog)).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(header(dialog)).toBeFocused();
  // The link stays out of the menu's column: its focus ring (4px outside it) never reaches the "…".
  const link = (await header(dialog).boundingBox())!;
  const actions = (await dialog.locator('.pb-name-card__actions').boundingBox())!;
  expect(link.x + link.width + 4).toBeLessThan(actions.x);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'More actions' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(moderators(dialog).first()).toBeFocused();
  for (let step = 0; step < 3; step++) await page.keyboard.press('Tab');
  await expect(moderators(dialog).last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Join' })).toBeFocused();
});

test('a community card’s header: one link to the community, quiet at rest, underlined on hover; pressing it opens the page', async ({
  page,
}) => {
  await gotoHydrated(page, feed);
  await rest(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  const self = header(dialog);
  await expect(self).toHaveAccessibleName(new RegExp(`^Night Trains !${seed.communities.nighttrains}@`));
  await expect(self).toHaveAttribute('href', new RegExp(`^/c/${seed.communities.nighttrains}`));
  await expect(self.locator('.pb-name-card__avatar')).toBeVisible();
  await expect(self).toContainText('Night Trains');
  await expect(self).toHaveCSS('text-decoration-line', 'none');

  await onto(page, self.getByText('Night Trains'));
  await expect(self).toHaveCSS('text-decoration-line', 'underline');
  await self.click();
  await landed(page, new RegExp(`/c/${seed.communities.nighttrains}`));
  await expect(card(page)).toHaveCount(0);
});

test('a person card’s header: one link to the profile, by pointer and by keyboard', async ({ page }) => {
  await gotoHydrated(page, feed);
  await rest(page, authorName(page));
  const dialog = page.getByRole('dialog', { name: `About @${seed.people.juniper}` });
  const self = header(dialog);
  await expect(self).toHaveAccessibleName(`Juniper Vale @${seed.people.juniper}`);
  await expect(self).toHaveAttribute('href', `/u/${seed.people.juniper}`);
  // Signed out there is no "…", so the header is the link alone, with no actions column beside it.
  await expect(dialog.locator('.pb-name-card__actions')).toHaveCount(0);
  await onto(page, self.getByText('Juniper Vale'));
  await expect(self).toHaveCSS('text-decoration-line', 'underline');
  await page.mouse.move(1250, 700, { steps: 5 });
  await expect(card(page)).toHaveCount(0);

  await tabTo(page, authorName(page));
  // The summary is in (the header link is there) before Tab moves into the card.
  await expect(header(dialog)).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(self).toBeFocused();
  await page.keyboard.press('Enter');
  await landed(page, `/u/${seed.people.juniper}`);
  await expect(card(page)).toHaveCount(0);
});

test('a person card signed in by keyboard: the header link, then the menu, and no separate View profile', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${seed.people.viewer}`, seed.password);
  await landed(page, '/');
  await gotoHydrated(page, feed);
  await tabTo(page, authorName(page));
  const dialog = page.getByRole('dialog', { name: `About @${seed.people.juniper}` });
  // The summary is in (the header link is there) before Tab moves into the card.
  await expect(header(dialog)).toBeVisible();
  await expect(dialog.getByRole('link')).toHaveCount(1);
  await expect(dialog.getByRole('link', { name: 'View profile' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(header(dialog)).toBeFocused();
  // The link stays out of the menu's column: its focus ring (4px outside it) never reaches the "…".
  const link = (await header(dialog).boundingBox())!;
  const actions = (await dialog.locator('.pb-name-card__actions').boundingBox())!;
  expect(link.x + link.width + 4).toBeLessThan(actions.x);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'More actions' })).toBeFocused();
});

// The moderators' links last. Mux keeps the card open while a moderator's tooltip shows: it still closes
// when the pointer leaves, on Escape (the tooltip takes the first), when focus leaves and for another name.
test('a community card: hovering a moderator shows the handle, and pressing the picture opens their profile', async ({ page }) => {
  await gotoHydrated(page, feed);
  await rest(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await expect(dialog).toBeVisible();
  // Four of the five moderators, each a link named by the handle, to the profile.
  await expect(moderators(dialog)).toHaveCount(4);
  const first = moderators(dialog).first();
  const handle = (await first.getAttribute('aria-label'))!;
  expect(handle).toMatch(/^@\w+$/);
  await expect(first).toHaveAccessibleName(handle);
  await expect(first).toHaveAttribute('href', `/u/${handle.slice(1)}`);
  await expect(dialog.getByRole('link', { name: handle, exact: true })).toHaveCount(1);

  await onto(page, first);
  await expect(page.getByRole('tooltip')).toHaveText(handle);
  await expect(dialog).toBeVisible();
  await first.click();
  await landed(page, `/u/${handle.slice(1)}`);
  await expect(card(page)).toHaveCount(0);
});

test('a moderator by keyboard: after the header link, the handle shows on focus and Enter opens the profile', async ({ page }) => {
  await gotoHydrated(page, feed);
  await tabTo(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  // The summary is in (the header link is there) before Tab moves into the card.
  await expect(header(dialog)).toBeVisible();
  // Signed out: the header link, then the moderators.
  await page.keyboard.press('Tab');
  await expect(header(dialog)).toBeFocused();
  await page.keyboard.press('Tab');
  const first = moderators(dialog).first();
  await expect(first).toBeFocused();
  const handle = (await first.getAttribute('aria-label'))!;
  await expect(page.getByRole('tooltip')).toHaveText(handle);
  await expect(first).toHaveAccessibleDescription(handle);
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Enter');
  await landed(page, `/u/${handle.slice(1)}`);
  await expect(card(page)).toHaveCount(0);
});

test('the pointer leaving a moderator’s picture closes the card, and another name’s card replaces it', async ({ page }) => {
  await gotoHydrated(page, feed);
  await rest(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  const first = moderators(dialog).first();
  await onto(page, first);
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(dialog).toBeVisible();
  // Away to the empty foot of the rail: the tooltip and the card close.
  await page.mouse.move(1250, 700, { steps: 5 });
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);

  // Back onto a moderator, then onto another row's name: that name's card takes its place.
  await rest(page, communityName(page));
  await onto(page, moderators(dialog).first());
  await expect(page.getByRole('tooltip')).toBeVisible();
  const other = await uncoveredAuthor(page);
  await other.name.hover();
  await expect(page.getByRole('dialog', { name: `About @${other.handle}` })).toBeVisible();
  await expect(card(page)).toHaveCount(1);
});

test('Escape on a focused moderator closes the tooltip, then the card, and puts focus back on the name; Tab past the last control closes the card', async ({
  page,
}) => {
  await gotoHydrated(page, feed);
  const name = communityName(page);
  await tabTo(page, name);
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  // The summary is in (the header link is there) before Tab moves into the card.
  await expect(header(dialog)).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(moderators(dialog).first()).toBeFocused();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(moderators(dialog).first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(name).toBeFocused();

  // Again: the header link, the four moderators, the last control (Sign in to join), and on to the row's
  // author: the card closes, and the author's opens in its place.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(header(dialog)).toBeVisible();
  for (let step = 0; step < 6; step++) await page.keyboard.press('Tab');
  await expect(dialog.getByRole('link', { name: 'Sign in to join' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(authorName(page)).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: `About @${seed.people.juniper}` })).toBeVisible();
  await expect(card(page)).toHaveCount(1);
});

test('with keyboard focus on a moderator, another name’s card replaces this one: one card at a time', async ({ page }) => {
  await gotoHydrated(page, feed);
  await tabTo(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await expect(header(dialog)).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(moderators(dialog).first()).toBeFocused();
  await expect(page.getByRole('tooltip')).toBeVisible();
  const other = await uncoveredAuthor(page);
  await rest(page, other.name);
  await expect(page.getByRole('dialog', { name: `About @${other.handle}` })).toBeVisible();
  await expect(card(page)).toHaveCount(1);
});

test('Escape on the name closes a card the pointer rests on', async ({ page }) => {
  await gotoHydrated(page, feed);
  const name = communityName(page);
  await tabTo(page, name);
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await expect(header(dialog)).toBeVisible();
  await onto(page, header(dialog));
  await expect(name).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
});

test('signed in, Tab from the last moderator (its tooltip open) reaches Join, and past it closes the card', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${seed.people.viewer}`, seed.password);
  await landed(page, '/');
  await gotoHydrated(page, feed);
  await tabTo(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await expect(header(dialog)).toBeVisible();
  // The header link, the menu and the four moderators.
  for (let step = 0; step < 6; step++) await page.keyboard.press('Tab');
  await expect(moderators(dialog).last()).toBeFocused();
  await expect(page.getByRole('tooltip')).toBeVisible();
  // Join along the foot is the card's last control: the tooltip closes and the card stays.
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Join' })).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  // Focus moves on to the row's next name, the author, whose own card opens in its place.
  await page.keyboard.press('Tab');
  await expect(authorName(page)).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: `About @${seed.people.juniper}` })).toBeVisible();
  await expect(card(page)).toHaveCount(1);
});

test('with keyboard focus on a moderator, a click elsewhere closes the card', async ({ page }) => {
  await gotoHydrated(page, feed);
  await tabTo(page, communityName(page));
  const dialog = page.getByRole('dialog', { name: `About !${seed.communities.nighttrains}` });
  await expect(header(dialog)).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(moderators(dialog).first()).toBeFocused();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.mouse.click(1250, 700);
  await expect(card(page)).toHaveCount(0);
});
