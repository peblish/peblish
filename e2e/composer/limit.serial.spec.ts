import { expect, test, type Page } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';
import { postLimitBaseline, setPostLimit } from './limit.ts';
import { choose, composeIn, seed, type Seed, signedIn } from './support.ts';

// The post limit on Create post: a wait between posts and a number an hour, per account, set in the admin
// settings. A refusal says in how many minutes the next post can be made, with scripts and without. It saves
// a site setting every post reads, so it is a serial spec (e2e/playwright.config.ts), and puts the e2e
// baseline back when done.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

let world: Seed;
test.beforeAll(() => {
  world = seed();
});
test.afterAll(() => {
  setPostLimit(postLimitBaseline);
});

/** Fills Create post with a text post in the open community and sends it; with scripts, once the form has hydrated. */
async function post(page: Page, title: string, scripts = true) {
  const path = composeIn(world.communities.open.handle);
  await (scripts ? gotoHydrated(page, path) : page.goto(path));
  await choose(page, world.communities.open.handle);
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Post', exact: true }).click();
}

test('the second post within the wait is refused with the minutes left, and the words stay in the form', async ({ browser, baseURL }) => {
  setPostLimit({ perHour: 30, wait: 2 });
  const context = await signedIn(browser, baseURL!, world.people.poster, world.password);
  const page = await context.newPage();
  await post(page, 'First within the limit');
  await page.waitForURL(/\/post\/[0-9a-f-]{36}$/);
  await post(page, 'Second too soon');
  await expect(page.getByRole('alert')).toHaveText('There is a short wait between posts. You can post again in 2 minutes.');
  await expect(page).toHaveURL(/\/submit/);
  await expect(page.getByLabel('Title')).toHaveValue('Second too soon');
  await context.close();
});

test('without scripts the refusal comes back to the form with its minutes', async ({ browser }) => {
  setPostLimit({ perHour: 30, wait: 2 });
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  // The password form is its own page since sign-in by emailed code (auth/support.ts signIn).
  await page.goto('/auth/password');
  await page.getByLabel('Email or handle').fill(`@${world.people.banned}`);
  await page.getByLabel('Password', { exact: true }).fill(world.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('/');
  await post(page, 'First without scripts', false);
  await page.waitForURL(/\/post\/[0-9a-f-]{36}$/);
  await post(page, 'Second without scripts', false);
  await page.waitForURL(/\/submit\?.*error=post\.too_soon.*minutes=2/);
  await expect(page.getByRole('alert')).toHaveText('There is a short wait between posts. You can post again in 2 minutes.');
  await expect(page.getByLabel('Title')).toHaveValue('Second without scripts');
  await context.close();
});

test('past the number an hour the next post is refused until the hour is over, in German too', async ({ browser, baseURL }) => {
  setPostLimit({ perHour: 1, wait: 0 });
  const context = await signedIn(browser, baseURL!, world.people.moderator, world.password);
  const page = await context.newPage();
  await post(page, 'The one post this hour');
  await page.waitForURL(/\/post\/[0-9a-f-]{36}$/);
  await post(page, 'One too many');
  await expect(page.getByRole('alert')).toHaveText(
    /^You have made as many posts as you can in an hour\. You can post again in (60|59) minutes\.$/,
  );
  // The same refusal as the way back without scripts brings it, for a German browser.
  const german = await browser.newContext({ baseURL, locale: 'de-DE', storageState: await context.storageState() });
  const de = await german.newPage();
  await de.goto('/submit?error=post.hourly_limit&minutes=1');
  await expect(de.getByRole('alert')).toHaveText(
    'Du hast so viele Beiträge erstellt, wie in einer Stunde möglich sind. Du kannst in 1 Minute wieder posten.',
  );
  await german.close();
  await context.close();
});
