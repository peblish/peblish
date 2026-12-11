import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { radioLabel, seed, signedIn, type Seed } from '../composer/support.ts';

// A box ticked and a radio chosen in a server-rendered form before the page's scripts have run are
// kept when they take over: the controls still show them, the fields that follow them show, and the
// form posts them. The other choice controls are covered on the harness page in
// e2e/ui-pieces/kept-choices.spec.ts. Seeds the lane database, so against a remote BASE_URL it skips.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ timeout: 90_000 });

let world: Seed;
let poster: BrowserContext;
test.beforeAll(async ({ browser, baseURL }) => {
  world = seed();
  poster = await signedIn(browser, baseURL!, world.people.poster, world.password);
});
test.afterAll(() => poster.close());

/** Holds back every script the page asks for until the returned function is called; later ones pass at once. */
async function holdScripts(page: Page): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/*', async (route: Route) => {
    if (route.request().resourceType() === 'script') await gate;
    await route.continue();
  });
  return release;
}

test('a box ticked and a radio chosen before the page hydrates are shown, followed and posted', async ({ browser, baseURL }) => {
  // The poster's session with nothing stored, so no saved draft stands in for the server's form.
  const context = await browser.newContext({ baseURL, storageState: { cookies: (await poster.storageState()).cookies, origins: [] } });
  const page = await context.newPage();
  const release = await holdScripts(page);
  await page.goto(`/submit?community=${world.communities.open.handle}`, { waitUntil: 'commit' });
  const box = page.getByRole('checkbox', { name: 'NSFW' });
  const radio = page.getByRole('radio', { name: 'Link', exact: true });
  await radioLabel(box).click();
  await radioLabel(radio).click();
  await expect(box).toBeChecked();
  await expect(radio).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.dataset.hydrated)).toBeUndefined();
  // Back to the top first: the view header's observer does not expect a page scrolled before it starts.
  await page.evaluate(() => window.scrollTo(0, 0));

  release();
  await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached', timeout: 30_000 });
  await expect(box).toBeChecked();
  await expect(radio).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Text', exact: true })).not.toBeChecked();
  // The fields that follow the radio's choice show.
  await expect(page.getByLabel('URL')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Body', exact: true })).toBeHidden();

  await page.getByLabel('URL').fill('https://example.test/chosen-early');
  await page.getByLabel('Title').fill('Chosen early');
  const posted = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/submit');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  const sent = (await posted).postData() ?? '';
  expect(sent).toMatch(/name="type"\r\n\r\nlink\r\n/);
  expect(sent).toMatch(/name="nsfw"\r\n\r\n[^\r]*\r\n/);
  await page.waitForURL(/\/post\//);
  await context.close();
});
