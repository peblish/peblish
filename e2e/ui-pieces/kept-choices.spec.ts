import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { recordConsole } from '../support/route-marker.ts';

// A choice made in a server-rendered checkbox, radio group, switch or select before the page's
// script runs is kept when the script takes over: the control still shows it, the code that holds
// it hears of it, and the form posts it. The controls are packages/ui's own wrappers, on the
// harness page harness/choices.jsx, rendered by the harness's server bundle and hydrated by its
// client bundle (as in linked-pieces.spec.ts), so the spec needs neither the app server nor a database.

const origin = 'http://kept-choices.test';
// Its own build folder: linked-pieces.spec.ts may build the same harness at the same time.
const out = join(import.meta.dirname, '../artifacts/ui-pieces-harness-choices');

type Assets = { script: string; css: string[] };
type Chunk = { file: string; css?: string[]; isEntry?: boolean };

let render: (url: string, assets: Assets) => string;
let assets: Assets;

test.beforeAll(async () => {
  execFileSync('node', [join(import.meta.dirname, 'harness/build.mjs'), out], { stdio: 'pipe' });
  const manifest: Record<string, Chunk> = JSON.parse(readFileSync(join(out, 'client/.vite/manifest.json'), 'utf8'));
  const entry = Object.values(manifest).find((chunk) => chunk.isEntry);
  if (!entry) throw new Error('the harness build has no entry chunk');
  assets = { script: `/${entry.file}`, css: (entry.css ?? []).map((file) => `/${file}`) };
  render = (await import(pathToFileURL(join(out, 'server/server.mjs')).href)).render;
});

/** The choices page with its script held back until `release()`. A POST answers with the posted body. */
async function open(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 1600 }, reducedMotion: 'reduce' });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await context.route(`${origin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.startsWith('/assets/')) {
      if (url.pathname.endsWith('.js')) await held;
      return route.fulfill({ path: join(out, 'client', url.pathname) });
    }
    if (request.method() === 'POST') return route.fulfill({ contentType: 'text/plain', body: request.postData() ?? '' });
    return route.fulfill({ contentType: 'text/html', body: render(url.href, assets) });
  });
  const page = await context.newPage();
  const logs = recordConsole(page);
  // A held module script also holds back DOMContentLoaded, so wait for the markup instead.
  await page.goto(`${origin}/choices`, { waitUntil: 'commit' });
  await page.locator('form').waitFor({ state: 'attached' });
  return { context, page, logs, release };
}

const hydrated = (page: Page) => page.locator('html[data-hydrated]').waitFor({ state: 'attached' });

/**
 * Records, before every frame is painted, what each control in the form holds, until `stop()`;
 * returns the distinct states seen. One state means nothing on screen moved from the choices.
 */
async function watchFrames(page: Page) {
  await page.evaluate(() => {
    const seen = new Set<string>();
    const state = () =>
      JSON.stringify(
        [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('form input, form select')].map((control) =>
          control instanceof HTMLSelectElement ? control.value : control.checked,
        ),
      );
    let running = true;
    const frame = () => {
      seen.add(state());
      if (running) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    Object.assign(window, {
      stopWatch: () => {
        running = false;
        return [...seen];
      },
    });
  });
  return () => page.evaluate(() => (window as unknown as { stopWatch: () => string[] }).stopWatch());
}

test('choices made before the script runs are kept, heard and posted, with nothing reset on screen', async ({ browser }) => {
  const { context, page, logs, release } = await open(browser);
  // Without the script, the browser's own controls take each choice.
  await page.getByText('Early box').click();
  await page.getByText('Kept box').click();
  await page.getByText('Led box').click();
  await page.getByText('Lone box').click();
  await page.getByText('Two', { exact: true }).click();
  await page.getByText('Fresh B').click();
  await page.getByText('Right', { exact: true }).click();
  await page.getByText('Set X').click();
  await page.getByText('Set Z').click();
  await page.getByText('Set W').click();
  await page.getByText('Flip').click();
  await page.getByText('Lamp').click();
  await page.getByLabel('Size').selectOption('l');
  await page.getByLabel('Tone').selectOption('loud');
  expect(await page.evaluate(() => document.documentElement.dataset.hydrated)).toBeUndefined();

  const frames = await watchFrames(page);
  release();
  await hydrated(page);
  // A few more frames after the render that follows hydration.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await frames()).toHaveLength(1);

  const checked = async (name: string, value: string) => page.locator(`input[name="${name}"][value="${value}"]`).isChecked();
  expect(await checked('early', 'yes')).toBe(true);
  expect(await checked('kept', 'yes')).toBe(false);
  expect(await checked('led', 'yes')).toBe(true);
  expect(await checked('lone', 'yes')).toBe(true);
  expect(await checked('still', 'yes')).toBe(true);
  expect(await checked('pick', 'two')).toBe(true);
  expect(await checked('fresh', 'b')).toBe(true);
  expect(await checked('steer', 'right')).toBe(true);
  expect(await checked('set', 'x')).toBe(false);
  expect(await checked('set', 'z')).toBe(true);
  expect(await checked('set', 'w')).toBe(true);
  expect(await checked('flip', 'on')).toBe(false);
  expect(await checked('lamp', 'on')).toBe(true);
  // The page's own state followed the choices it holds; the control left alone told it nothing.
  await expect(page.getByTestId('led')).toHaveText('on');
  await expect(page.getByTestId('steer')).toHaveText('right');
  await expect(page.getByTestId('flip')).toHaveText('off');
  await expect(page.getByTestId('size')).toHaveText('l');
  await expect(page.getByTestId('tone')).toHaveText('loud');
  await expect(page.getByTestId('heard')).toHaveText('0');
  // A box in a group leaves its choice to the group, which holds it: the box's own handler hears nothing.
  await expect(page.getByTestId('box-heard')).toHaveText('0');
  // Drawn as chosen: the indicators read the components' state once hydrated.
  await expect(page.locator('.muxui-checkbox-field__button').filter({ hasText: 'Kept box' })).not.toHaveAttribute(
    'data-muxui-state-selected',
  );
  await expect(page.locator('.muxui-checkbox-field__button').filter({ hasText: 'Early box' })).toHaveAttribute('data-muxui-state-selected');

  // Still working afterwards: a click changes the choice it lands on.
  await page.getByText('Early box').click();
  expect(await checked('early', 'yes')).toBe(false);
  await page.getByText('Early box').click();

  await page.getByRole('button', { name: 'Send' }).click();
  const posted = new URLSearchParams((await page.locator('body').innerText()).trim());
  expect(Object.fromEntries([...posted.keys()].map((key) => [key, posted.getAll(key).join(',')]))).toEqual({
    early: 'yes',
    led: 'yes',
    still: 'yes',
    lone: 'yes',
    pick: 'two',
    fresh: 'b',
    steer: 'right',
    set: 'z,w',
    lamp: 'on',
    fixed: 'still',
    size: 'l',
    tone: 'loud',
  });
  expect(logs.problems()).toEqual([]);
  await context.close();
});

test('a read-only control takes no choice made before the script runs: it tells nothing and shows and posts what was rendered', async ({
  browser,
}) => {
  const { context, page, logs, release } = await open(browser);
  // A native checkbox ignores readonly and nothing stops a radio, so the browser takes both clicks.
  await page.getByText('Locked').click();
  await page.getByText('Moved').click();
  const checked = async (name: string, value: string) => page.locator(`input[name="${name}"][value="${value}"]`).isChecked();
  expect(await checked('locked', 'on')).toBe(true);
  expect(await checked('fixed', 'moved')).toBe(true);

  release();
  await hydrated(page);
  expect(await checked('locked', 'on')).toBe(false);
  expect(await checked('fixed', 'still')).toBe(true);
  expect(await checked('fixed', 'moved')).toBe(false);
  await expect(page.getByTestId('locked')).toHaveText('0');
  await page.getByRole('button', { name: 'Send' }).click();
  const posted = new URLSearchParams((await page.locator('body').innerText()).trim());
  expect(posted.getAll('locked')).toEqual([]);
  expect(posted.getAll('fixed')).toEqual(['still']);
  expect(logs.problems()).toEqual([]);
  await context.close();
});

test('controls left alone hydrate as rendered and tell the page nothing', async ({ browser }) => {
  const { context, page, logs, release } = await open(browser);
  const frames = await watchFrames(page);
  release();
  await hydrated(page);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await frames()).toHaveLength(1);
  await expect(page.getByTestId('heard')).toHaveText('0');
  await expect(page.getByTestId('led')).toHaveText('off');
  await expect(page.getByTestId('steer')).toHaveText('left');
  await expect(page.getByTestId('size')).toHaveText('m');
  await expect(page.getByTestId('box-heard')).toHaveText('0');
  await expect(page.getByTestId('locked')).toHaveText('0');
  // A control mounted after hydration takes nothing in, even what the browser shows differently from its value.
  await page.getByRole('button', { name: 'Add late select' }).click();
  await expect(page.getByLabel('Late')).toBeVisible();
  await expect(page.getByTestId('late-heard')).toHaveText('0');
  expect(await page.evaluate(() => (window as unknown as { hydrationErrors: string[] }).hydrationErrors)).toEqual([]);
  expect(logs.problems()).toEqual([]);
  await context.close();
});
