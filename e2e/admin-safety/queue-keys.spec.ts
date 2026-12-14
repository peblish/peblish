import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';
import { postsTo } from './support.ts';

// The report queue keeps a note, a removal form and their buttons in each row of its list; this
// checks the fields behave as fields: arrows, typed letters and Tab do what they do in any form, and
// Enter in the explanation is a new line, never a post.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
// Each test signs in and walks several pages; other lanes share this machine, so allow for load.
test.describe.configure({ mode: 'serial', timeout: 90_000 });

type Seed = { password: string; moderator: { name: string }; titles: Record<'hate' | 'remove' | 'escalate' | 'dismiss', string> };
const root = join(import.meta.dirname, '../..');
let seed: Seed;
test.beforeAll(() => {
  seed = JSON.parse(execFileSync('node', ['packages/core/src/testing/seed-rep.ts', 'e2e'], { cwd: root, encoding: 'utf8' })) as Seed;
});

/** A group's row in the queue, by its post's title. */
const row = (page: Page, title: string) => page.locator('.rq-list > li', { hasText: title });

test('typing in a row’s fields acts as in any field', async ({ page }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${seed.moderator.name}`, seed.password);
  await landed(page, '/');
  await gotoHydrated(page, '/admin/reports');

  const hate = row(page, seed.titles.hate);
  const note = hate.getByRole('textbox', { name: 'Note' });
  await note.click();
  await page.keyboard.type('abc');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('X');
  await expect(note).toHaveValue('abXc');
  // Letters that begin other rows are typed in the field.
  await page.keyboard.press('ArrowRight');
  const other = seed.titles.remove.slice(0, 6);
  await page.keyboard.type(other);
  await expect(note).toHaveValue(`abXc${other}`);
  // The other keys stay in the field too (where they move the caret is the platform's).
  for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']) {
    await page.keyboard.press(key);
    await expect(note, key).toBeFocused();
  }
  await expect(note).toHaveValue(`abXc${other}`);
  // Tab goes to the next control in the row and Shift+Tab to the one before, as in any form.
  await page.keyboard.press('Tab');
  await expect(hate.getByRole('button', { name: 'Resolve' })).toBeFocused();
  await note.click();
  await page.keyboard.press('Shift+Tab');
  await expect(note).not.toBeFocused();
  expect(await hate.evaluate((item) => item.contains(document.activeElement) && document.activeElement !== document.body)).toBe(true);

  // The removal form's explanation: arrows move the caret and Enter is a new line, not a post.
  const remove = row(page, seed.titles.remove);
  await remove.getByRole('button', { name: 'Remove', exact: true }).click();
  const explanation = remove.getByLabel('Explanation');
  const sent = postsTo(page, '/admin/reports');
  await explanation.click();
  await page.keyboard.type('ab');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('X');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await expect(explanation).toHaveValue('aXb\ntwo');
  await page.waitForTimeout(500);
  expect(sent).toHaveLength(0);

  // Enter in a note resolves the group: Resolve is the form's first button (accepted, not a hazard).
  const dismiss = row(page, seed.titles.dismiss);
  await dismiss.getByRole('textbox', { name: 'Note' }).fill('Handled in chat');
  await dismiss.getByRole('textbox', { name: 'Note' }).press('Enter');
  await expect(row(page, seed.titles.dismiss)).toHaveCount(0, { timeout: 15_000 });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.get('intent')).toBe('resolve');
  expect(sent[0]!.get('note')).toBe('Handled in chat');
});
