import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// Follow thread on the post page (follow-thread.tsx): the bell alone, whose change is said once, in its polite
// status; it shows Mux's spinner while the change saves, for a second at least, and rings once the spinner gives
// way, never as the page loads. The journeys with the inbox are in
// e2e/notifications/follows.spec.ts; the cast is packages/core/src/testing/seed-notify.ts.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

type Cast = {
  password: string;
  reader: { name: string };
  fan: { name: string };
  post: { id: string };
  markerPost: { id: string };
  gatedPost: { id: string; title: string };
};

let cast: Cast;
test.beforeAll(() => {
  test.setTimeout(120_000);
  const root = join(import.meta.dirname, '../..');
  cast = JSON.parse(execFileSync('node', ['packages/core/src/testing/seed-notify.ts', 'e2e'], { cwd: root, encoding: 'utf8' })) as Cast;
});

/** Goes to another post inside the document, as a link does once hydrated. */
const openPost = (page: Page, id: string) =>
  page.evaluate(
    (target) =>
      (
        window as unknown as { __TSR_ROUTER__: { navigate(to: { to: string; params: { id: string } }): Promise<void> } }
      ).__TSR_ROUTER__.navigate({
        to: '/post/$id',
        params: { id: target },
      }),
    id,
  );
const bell = (page: Page) => page.getByRole('button', { name: 'Follow thread', exact: true });
const said = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const on = 'Following this thread. New comments come to your inbox.';
const off = 'No longer following this thread.';
/** The bell's icon animations running now (post.css rings it on a follow and settles it on an unfollow). */
const moving = (page: Page) =>
  bell(page)
    .locator('svg.lucide')
    .evaluate((icon) => icon.getAnimations().map((a) => (a as CSSAnimation).animationName));
/** The bell is settled on `pressed`: shown from the page's reloaded data and no longer busy. */
async function settled(page: Page, pressed: boolean) {
  await expect(bell(page)).not.toHaveAttribute('aria-busy', 'true');
  await expect(bell(page)).toHaveAttribute('aria-pressed', String(pressed));
}

test('the bell’s change is said once, in its status, and it rings on the press alone', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${cast.reader.name}`, cast.password);
  await landed(page, '/');
  await gotoHydrated(page, `/post/${cast.post.id}`);
  await expect(bell(page)).toHaveAttribute('aria-pressed', 'false');

  // A quick save still spins for the minimum from the press; the ring starts once the bell shows again.
  await bell(page).focus();
  const pressed = Date.now();
  await page.keyboard.press('Enter');
  await expect(bell(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(bell(page)).toHaveAttribute('aria-busy', 'true');
  await expect(bell(page).locator('svg.lucide')).toBeHidden();
  expect(await moving(page)).toEqual([]);
  await expect(bell(page)).not.toHaveAttribute('aria-busy', 'true');
  expect(Date.now() - pressed).toBeGreaterThanOrEqual(1000);
  await expect(bell(page).locator('svg.lucide')).toBeVisible();
  await expect.poll(() => moving(page)).toEqual(['post-bell-ring']);
  await expect(said(page, on)).toHaveCount(1);
  await expect(bell(page)).toBeFocused();
  await settled(page, true);

  // Followed as the page loads: the bell is on, and still.
  await gotoHydrated(page, `/post/${cast.post.id}`);
  await expect(bell(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await moving(page)).toEqual([]);

  // A second press while the first saves does nothing (Mux's pending button is aria-disabled, so it is forced
  // here): one request, and the bell stays as the first asked.
  let sent = 0;
  page.on('request', (request) => void (request.method() === 'POST' && new URL(request.url()).pathname === '/notifications' && sent++));
  await bell(page).click();
  await expect(bell(page)).toHaveAttribute('aria-busy', 'true');
  await bell(page).click({ force: true });
  await expect(bell(page)).toHaveAttribute('aria-busy', 'true');
  await expect(bell(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(said(page, off)).toHaveCount(1);
  expect(sent).toBe(1);
  await expect(said(page, on)).toHaveCount(0);
  await settled(page, false);

  await bell(page).click();
  await expect(bell(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(said(page, on)).toHaveCount(1);
  await expect(said(page, off)).toHaveCount(0);

  // What was said and pressed belongs to that post: the router reuses the page for the next post in the same
  // document, and its status is empty and its bell still there.
  await page.evaluate(() => Object.assign(window, { __survives: true }));
  await openPost(page, cast.markerPost.id);
  await expect(page).toHaveURL(new RegExp(`/post/${cast.markerPost.id}$`));
  await expect(bell(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(said(page, on)).toHaveCount(0);
  expect(await moving(page)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __survives?: boolean }).__survives)).toBe(true);
});

test('a follower whose thread is gated since can unfollow there without scripts; nobody else is offered it', async ({ browser, page }) => {
  const gated = `/post/${cast.gatedPost.id}`;
  // Signed out, and signed in without following: the gate, and no bell.
  await gotoHydrated(page, gated);
  await expect(page.locator('main.gate')).toBeVisible();
  await expect(bell(page)).toHaveCount(0);
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${cast.reader.name}`, cast.password);
  await landed(page, '/');
  await gotoHydrated(page, gated);
  await expect(page.locator('main.gate')).toBeVisible();
  await expect(bell(page)).toHaveCount(0);

  // The follower, with scripts off: the gate still withholds the post, and the bell undoes the follow.
  const plain = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await plain.goto('/auth/sign-in');
  await signIn(plain, `@${cast.fan.name}`, cast.password);
  await plain.waitForURL('/');
  await plain.goto(gated);
  await expect(plain.locator('main.gate')).toBeVisible();
  await expect(plain.getByText(cast.gatedPost.title)).toHaveCount(0);
  await expect(bell(plain)).toHaveAttribute('aria-pressed', 'true');
  await bell(plain).click();
  await plain.waitForURL(gated);
  await expect(plain.locator('main.gate')).toBeVisible();
  await expect(bell(plain)).toHaveCount(0);
  await plain.context().close();
});
