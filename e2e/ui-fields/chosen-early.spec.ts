import { expect, test, type Page, type Route } from '@playwright/test';
import { radioLabel } from '../composer/support.ts';
import { recordConsole } from '../support/route-marker.ts';

// A box ticked and radios chosen in a server-rendered form before the page's scripts have run are
// kept when they take over: the controls still show them, the page's own state follows them, and
// the form posts them. The form is the component gallery's (/kit, routes/kit/-chosen-fields.tsx), on
// the app's own server; every kind of choice control is covered on the harness page in
// e2e/ui-pieces/kept-choices.spec.ts.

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

/** The gallery's form, with its scripts held back until the returned function is called. */
async function openHeld(page: Page) {
  const release = await holdScripts(page);
  await page.goto('/kit', { waitUntil: 'commit' });
  const form = page.getByTestId('kit-chosen');
  await form.waitFor({ state: 'attached', timeout: 30_000 });
  return { form, release };
}

const hydrated = (page: Page) => page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached', timeout: 30_000 });

test('a box ticked and radios chosen before the page hydrates are shown, followed and posted', async ({ page }) => {
  const logs = recordConsole(page);
  const { form, release } = await openHeld(page);
  const box = form.getByRole('checkbox', { name: 'Marked' });
  const linked = form.getByRole('radio', { name: 'Linked' });
  const second = form.getByRole('radio', { name: 'Second' });
  for (const control of [box, linked, second]) await radioLabel(control).click();
  for (const control of [box, linked, second]) await expect(control).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.dataset.hydrated)).toBeUndefined();

  release();
  await hydrated(page);
  for (const control of [box, linked, second]) await expect(control).toBeChecked();
  await expect(form.getByRole('radio', { name: 'Plain' })).not.toBeChecked();
  await expect(form.getByRole('radio', { name: 'First' })).not.toBeChecked();
  await expect(form.getByTestId('kit-chosen-heard')).toHaveText('marked linked');

  // Still working afterwards: the group that started with no choice takes the next one.
  await radioLabel(form.getByRole('radio', { name: 'First' })).click();
  await expect(form.getByRole('radio', { name: 'First' })).toBeChecked();
  await form.getByRole('button', { name: 'Send chosen' }).click();
  await expect(form.getByTestId('kit-chosen-sent')).toHaveText('marked=yes&kind=linked&unset=first');
  expect(logs.problems()).toEqual([]);
});

// React Aria warns, in development builds only, when a control changes from uncontrolled to
// controlled. The production build these specs usually run against prints no such warning, so this
// runs only where the page is served by the development server.
test('a radio group with no choice yet takes one made before the page hydrates without changing how it is held', async ({ page }) => {
  const logs = recordConsole(page);
  const { form, release } = await openHeld(page);
  // Only the development server serves modules under Vite's own /@ paths (/@id/, /@vite/, /@fs/).
  test.skip((await page.locator('script[src^="/@"]').count()) === 0, 'needs the development server (pnpm dev): only it warns');
  await radioLabel(form.getByRole('radio', { name: 'Second' })).click();
  release();
  await hydrated(page);
  await expect(form.getByRole('radio', { name: 'Second' })).toBeChecked();
  // Development builds print their warnings after the render that triggers them: give them a moment.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
  expect(logs.messages.filter(({ text }) => /uncontrolled|controlled to/i.test(text))).toEqual([]);
});
