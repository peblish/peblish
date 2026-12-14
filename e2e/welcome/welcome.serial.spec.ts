import { expect, test, type Page } from '@playwright/test';
import { listLocalCommunities } from '../../packages/core/src/communities/read.ts';
import { localHandles } from '../../packages/core/src/identity/handles.ts';
import { closePools } from '../../packages/core/src/db/pools.ts';
import { db } from '../../packages/core/src/db/read.ts';
import { localInstance } from '../../packages/core/src/db/local-instance.ts';
import { readSetting } from '../../packages/core/src/settings/read.ts';
import { PASSWORD, seedAccount, seedSetting } from '../../packages/core/src/testing/seed-a.ts';
import { seedActor } from '../../packages/core/src/testing/seed.ts';
import { exampleAddress } from '../../packages/web/src/routes/index/-welcome/state.ts';
import { expectAccessible, landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The signed-out welcome on the home page: a visitor on `/` sees it above the posts, with the ways in for sign-up
// paused (switched off, or the account cap reached) and open; a signed-in person never does, nor does any other
// feed. It cannot be hidden. It saves registration.enabled and registration.cap, which the sign-up specs read, so
// it is a serial spec and puts both back after.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database to set the registration settings (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

let saved: { enabled: boolean; cap: number } | undefined;
let person: { name: string };
/** The address the paused line names, worked out from the communities as the server does. */
let example: string | null;

test.beforeAll(async () => {
  saved = { enabled: await readSetting('registration.enabled'), cap: await readSetting('registration.cap') };
  const suffix = Math.random().toString(36).slice(2, 8);
  const { origin, id } = await localInstance(db());
  // At least one open local community, so the paused line has a real one to name.
  await seedActor({ id, domain: new URL(origin).host, local: true }, 'Group', `welcome_${suffix}`);
  person = await seedAccount(`welcomer_${suffix}`);
  example = exampleAddress(await listLocalCommunities(), (await localHandles()).host);
});
test.afterAll(async () => {
  if (saved) {
    await seedSetting('registration.enabled', saved.enabled);
    await seedSetting('registration.cap', saved.cap);
  }
  await closePools();
});

const welcome = (page: Page) => page.getByRole('region', { name: 'Communities on the fediverse' });

async function paused() {
  await seedSetting('registration.enabled', false);
  await seedSetting('registration.cap', saved?.cap ?? 25);
}

test('paused: the reasons, Browse communities and Sign in, and a real local community to follow from elsewhere', async ({
  page,
  request,
}) => {
  await paused();
  await gotoHydrated(page, '/');
  const section = welcome(page);
  await expect(section.getByRole('heading', { level: 2, name: 'Communities on the fediverse' })).toBeVisible();
  // The page's own heading is still the feed's.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Home');
  await expect(section.getByRole('listitem')).toHaveText([
    /^Talk in communities/,
    /^One account, many servers/,
    /^Read along, no account needed/,
  ]);
  await expect(section.getByText('Start your own community')).toHaveCount(0);
  await expect(section.getByRole('link', { name: 'Browse communities' })).toHaveAttribute('href', '/communities');
  await expect(section.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/sign-in');
  await expect(section.getByRole('link', { name: 'Sign up with an invite' })).toHaveCount(0);
  // The icons are decorative.
  await expect(section.locator('svg:not([aria-hidden="true"])')).toHaveCount(0);
  // Nothing hides it.
  await expect(section.getByRole('button')).toHaveCount(0);
  await expect(section.locator('form')).toHaveCount(0);

  expect(example).not.toBeNull();
  await expect(section.getByText('Sign-up is paused for now.', { exact: false })).toHaveText(
    `Sign-up is paused for now. Already on the fediverse? Follow any community here from your own server by its address, such as !${example}.`,
  );
  // The address is a community of this server's: its page is there.
  const name = example?.split('@')[0] ?? '';
  expect((await request.get(`/c/${name}`)).status()).toBe(200);

  // Above the posts, inside the page's main.
  const order = await page
    .getByRole('main')
    .evaluate((main) => [...main.querySelectorAll('.welcome, .feed-posts, .feed-list, .pb-empty-state')].map((node) => node.className));
  expect(order[0]).toBe('welcome');
  await expectAccessible(page);
});

test('a full account cap counts as paused', async ({ page }) => {
  await seedSetting('registration.enabled', true);
  await seedSetting('registration.cap', 1);
  await page.goto('/');
  await expect(welcome(page).getByText('Sign-up is paused for now.', { exact: false })).toBeVisible();
  await expect(welcome(page).getByRole('link', { name: 'Sign up with an invite' })).toHaveCount(0);
});

test('open: Sign up with an invite first, then Browse communities, and Sign in in the line under them', async ({ page }) => {
  await seedSetting('registration.enabled', true);
  await seedSetting('registration.cap', 1_000_000);
  await gotoHydrated(page, '/');
  const section = welcome(page);
  await expect(section.getByRole('link')).toHaveText(['Sign up with an invite', 'Browse communities', 'Sign in']);
  await expect(section.getByRole('link', { name: 'Sign up with an invite' })).toHaveAttribute('href', '/auth/sign-up');
  await expect(section.getByText('Sign-up needs an invite code.', { exact: false })).toHaveText(
    'Sign-up needs an invite code. Have an account? Sign in.',
  );
  await expect(section.getByText('Sign-up is paused', { exact: false })).toHaveCount(0);
  await expectAccessible(page);
});

test('only on the home page: not on Local or Subscribed', async ({ page }) => {
  await paused();
  for (const path of ['/local', '/subscribed']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(welcome(page)).toHaveCount(0);
  }
});

test('signed in, the home page never shows it', async ({ page }) => {
  await paused();
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${person.name}`, PASSWORD);
  await landed(page, '/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(welcome(page)).toHaveCount(0);
  await expect(page.locator('.welcome')).toHaveCount(0);
});

test('on a phone the reasons keep their labels and drop their sentences', async ({ page }) => {
  await paused();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const section = welcome(page);
  await expect(section.getByText('One account, many servers')).toBeVisible();
  await expect(section.getByText('From your account here, follow communities on other fediverse servers.')).toBeHidden();
});
