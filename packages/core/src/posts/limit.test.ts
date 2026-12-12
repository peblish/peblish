import { sql } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { siteSettings } from '../db/tables/site.ts';
import { writer } from '../db/write.ts';
import { throttles } from '../identity/tables.ts';
import { truncateAll } from '../testing/db.ts';
import { countPost } from './limit.ts';

beforeEach(truncateAll);

const mira = '00000000-0000-4000-8000-000000000001';
const lena = '00000000-0000-4000-8000-000000000002';

const set = (perHour: number, wait: number) =>
  writer()
    .insert(siteSettings)
    .values([
      { key: 'posting.per_hour', value: perHour },
      { key: 'posting.wait_minutes', value: wait },
    ])
    .onConflictDoUpdate({ target: siteSettings.key, set: { value: sql`excluded.value` } });

/** Moves every stored window back, as if that many minutes had passed. */
const later = (minutes: number) =>
  writer()
    .update(throttles)
    .set({ windowStart: sql`${throttles.windowStart} - make_interval(secs => ${minutes * 60})` });

test('by default one post, then a wait of two minutes, for that account only', async () => {
  expect((await countPost(mira)).ok).toBe(true);
  const refused = await countPost(mira);
  expect(refused).toMatchObject({ ok: false, reason: 'post.too_soon' });
  expect(!refused.ok && refused.secondsLeft).toBeGreaterThan(110);
  expect(!refused.ok && refused.secondsLeft).toBeLessThanOrEqual(120);
  expect((await countPost(lena)).ok).toBe(true);
  await later(2);
  expect((await countPost(mira)).ok).toBe(true);
});

test('trying again during the wait neither moves it nor uses the hour', async () => {
  await set(2, 2);
  expect((await countPost(mira)).ok).toBe(true);
  for (let i = 0; i < 5; i++) expect(await countPost(mira)).toMatchObject({ ok: false, reason: 'post.too_soon' });
  await later(2);
  // The second of two in the hour still passes: the refused tries took nothing from it.
  expect((await countPost(mira)).ok).toBe(true);
  await later(2);
  const refused = await countPost(mira);
  expect(refused).toMatchObject({ ok: false, reason: 'post.hourly_limit' });
  // The hour began with the first post, four minutes ago.
  expect(!refused.ok && refused.secondsLeft).toBeGreaterThan(55 * 60);
  expect(!refused.ok && refused.secondsLeft).toBeLessThanOrEqual(56 * 60);
});

test('an hourly refusal starts no wait, so the post after the hour passes at once', async () => {
  await set(1, 2);
  expect((await countPost(mira)).ok).toBe(true);
  await later(59);
  expect(await countPost(mira)).toMatchObject({ ok: false, reason: 'post.hourly_limit' });
  await later(1);
  expect((await countPost(mira)).ok).toBe(true);
});

test('with no wait set, only the hourly number counts', async () => {
  await set(3, 0);
  const results = [];
  for (let i = 0; i < 4; i++) results.push((await countPost(mira)).ok);
  expect(results).toEqual([true, true, true, false]);
});

test('a refunded count, for a post that was not made, leaves no wait and no part of the hour used', async () => {
  await set(1, 2);
  const counted = await countPost(mira);
  expect(counted.ok).toBe(true);
  if (counted.ok) await counted.refund();
  expect((await countPost(mira)).ok).toBe(true);
});

test('after a refunded count the wait is timed from the post that was made', async () => {
  const counted = await countPost(mira);
  if (counted.ok) await counted.refund();
  await later(1);
  expect((await countPost(mira)).ok).toBe(true);
  // A minute and a bit later: still inside the two minutes since that post.
  await later(1.2);
  expect(await countPost(mira)).toMatchObject({ ok: false, reason: 'post.too_soon' });
});

test('a lower number set by an admin applies to the hour already under way', async () => {
  await set(5, 0);
  for (let i = 0; i < 3; i++) expect((await countPost(mira)).ok).toBe(true);
  await set(3, 0);
  expect(await countPost(mira)).toMatchObject({ ok: false, reason: 'post.hourly_limit' });
});
