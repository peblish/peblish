import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type { Admin } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';
import { seedAdm, signInAdmin } from './support.ts';

// The admin Sign-in tab and its Google page (pick B): set up, on, off and removed, with scripts and
// without. Turning Google on changes what every sign-in page shows, so this runs in the serial
// project with its own admin, and Google goes back to not set up before and after (email-first.spec.ts
// expects no Google button). Google itself is never reached: "on" is proven by /auth/google's
// redirect to Google's address carrying the saved client ID.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial' });

const clientId = '424242-e2e.apps.googleusercontent.com';
const secret = 'GOCSPX-e2e-only-never-shown';
const googlePath = '/admin/sign-in/google';

let page: Page;
test.beforeAll(async ({ browser }) => {
  const { admin } = seedAdm('e2e-google') as { admin: Admin };
  page = await (await browser.newContext()).newPage();
  await signInAdmin(page, admin);
});
test.afterAll(async () => {
  seedAdm('google-reset');
  await page.context().close();
});

/** Where a signed-out start of Google sign-in goes: Google's address when on, the refusal when off. */
async function start(request: APIRequestContext): Promise<string> {
  const started = await request.post('/auth/google', { form: {}, maxRedirects: 0 });
  expect(started.status()).toBe(303);
  return started.headers()['location'] ?? '';
}

/** Whether a signed-out visitor's sign-in page offers Google. */
async function signInOffersGoogle(browser: Browser): Promise<boolean> {
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await gotoHydrated(visitor, '/auth/sign-in');
  const offered = await visitor.getByRole('button', { name: 'Continue with Google' }).isVisible();
  await context.close();
  return offered;
}

/** The modlog's Google changes so far, as the seed reads them. */
const googleLog = () =>
  (seedAdm('settings-log') as { changes: Record<string, unknown> }[]).filter(({ changes }) =>
    Object.keys(changes).some((key) => key.startsWith('google.')),
  );

test('set up with mistakes, then saved on, turned off and removed; the secret never comes back', async ({ browser, request }) => {
  const logged = googleLog().length;
  await gotoHydrated(page, '/admin/sign-in');
  const tabs = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(tabs.getByRole('link', { name: 'Sign-in' })).toHaveAttribute('aria-current', 'page');
  const ways = page.getByRole('list', { name: 'Ways to sign in' });
  await expect(ways.getByRole('listitem')).toHaveCount(3);
  await expect(ways.getByRole('listitem').nth(2)).toContainText('Not set up');
  await expect(page.getByTestId('google-return-uri')).toHaveText(/^https?:\/\/[^/]+\/auth\/google\/return$/);

  await ways.getByRole('link', { name: 'Set up' }).click();
  await page.waitForURL(googlePath);
  await expect(page).toHaveTitle(/^Google sign-in · /);
  await expect(page.getByRole('link', { name: 'Open OAuth clients' })).toHaveAttribute(
    'href',
    'https://console.developers.google.com/auth/clients',
  );

  // Both mistakes at once: an ID that is not Google's, and on without a secret.
  await page.getByLabel('Client ID').fill('feddit-login');
  await page.getByText('Offer Google sign-in', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForURL(/error=settings\.invalid/);
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was saved.' })).toBeVisible();
  await expect(page.getByText('This is not a Google client ID. It ends in .apps.googleusercontent.com.')).toBeVisible();
  await expect(page.getByText('Add the client secret to turn Google sign-in on.')).toBeVisible();
  await expect(page.getByLabel('Client ID')).toHaveValue('feddit-login');
  expect(googleLog()).toHaveLength(logged);

  await page.getByLabel('Client ID').fill(clientId);
  await page.getByLabel('Client secret').fill(secret);
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForURL(/saved=/);
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  await expect(page.getByText('Never shown again.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit the privacy page' })).toHaveAttribute('href', '/admin/pages/privacy/en');
  expect(await page.content()).not.toContain(secret);
  const on = new URL(await start(request));
  expect([on.origin, on.searchParams.get('client_id')]).toEqual(['https://accounts.google.com', clientId]);
  expect(await signInOffersGoogle(browser)).toBe(true);

  await page.getByText('Offer Google sign-in', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForURL(/saved=/);
  await expect(page.getByText('Off', { exact: true })).toBeVisible();
  expect(await start(request)).toBe('/auth/google?error=google.failed');
  expect(await signInOffersGoogle(browser)).toBe(false);

  await page.getByRole('button', { name: 'Remove credentials' }).click();
  await page.waitForURL(/remove=/);
  await expect(page.getByRole('heading', { name: 'Remove the Google credentials?' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove credentials' }).click();
  await page.waitForURL(/\/admin\/sign-in\?removed=/);
  await expect(page.getByRole('list', { name: 'Ways to sign in' }).getByRole('listitem').nth(2)).toContainText('Not set up');

  const log = googleLog().slice(logged);
  expect(log.map(({ changes }) => changes)).toEqual([
    {
      'google.client_id': { before: '', after: clientId },
      'google.enabled': { before: false, after: true },
      'google.client_secret': { before: 'none', after: 'saved' },
    },
    { 'google.enabled': { before: true, after: false } },
    { 'google.client_id': { before: clientId, after: '' }, 'google.client_secret': { before: 'saved', after: 'none' } },
  ]);
  expect(JSON.stringify(log)).not.toContain(secret);
});

test('without JavaScript: the address is plain text, and saving, Replace and removing all work as plain forms', async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
  const quiet = await context.newPage();
  try {
    await quiet.goto(googlePath);
    await expect(quiet.getByTestId('google-return-uri')).toBeVisible();
    await expect(quiet.getByRole('button', { name: 'Copy' })).toHaveCount(0);

    await quiet.getByLabel('Client ID').fill(clientId);
    await quiet.getByLabel('Client secret').fill(secret);
    await quiet.getByText('Offer Google sign-in', { exact: true }).click();
    await quiet.getByRole('button', { name: 'Save' }).click();
    await quiet.waitForURL(/saved=/);
    await expect(quiet.getByText('Never shown again.')).toBeVisible();
    expect(new URL(await start(request)).searchParams.get('client_id')).toBe(clientId);

    await quiet.getByRole('link', { name: 'Replace' }).click();
    await quiet.waitForURL(/replace=/);
    await expect(quiet.getByText('Replaces the saved secret when you save.')).toBeVisible();

    await quiet.getByRole('button', { name: 'Remove credentials' }).click();
    await quiet.waitForURL(/remove=/);
    await quiet.getByRole('button', { name: 'Remove credentials' }).click();
    await quiet.waitForURL(/\/admin\/sign-in\?removed=/);
    await expect(quiet.getByText('The Google credentials were removed.')).toBeVisible();
    expect(await start(request)).toBe('/auth/google?error=google.failed');
  } finally {
    await context.close();
  }
});
