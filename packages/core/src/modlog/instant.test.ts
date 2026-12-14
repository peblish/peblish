import { sql } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { db } from '../db/read.ts';
import { truncateAll } from '../testing/db.ts';
import { decodeCursor, encodeCursor } from './filters.ts';
import { isInstantText } from './instant.ts';
import { readModlogPage } from './page.ts';

beforeEach(truncateAll);

const accepted = [
  '2026-12-01 00:00:00+00',
  '2026-12-01 10:20:30.123456+00',
  '2024-02-29 23:59:59.5-05:30',
  '2026-12-01T10:20:30.123Z',
  '2026-12-01 10:20:30+0530',
];
const refused = [
  '2026-02-29 00:00:00+00',
  '2026-04-31 00:00:00+00',
  '2026-13-01 00:00:00+00',
  '2026-12-01 24:00:00+00',
  '2026-12-01 10:60:00+00',
  '2026-12-01 10:00:60+00',
  '0000-12-01 00:00:00+00',
  '2026-12-01 00:00:00',
  '2026-12-01 00:00:00+16',
  '2026-12-01 00:00:00.1234567+00',
  '   2026-12-01 00:00:00+00',
  '1-1-1 1:1:1+1',
];

test('a time is read as one only when it names a real instant, and every one read casts in the database', async () => {
  expect(accepted.filter((text) => !isInstantText(text))).toEqual([]);
  expect(refused.filter(isInstantText)).toEqual([]);
  for (const text of accepted) {
    const [row] = await db().execute<{ at: string }>(sql`select ${text}::timestamptz::text as at`);
    expect(row?.at).toBeTruthy();
  }
});

test('a modlog cursor whose time or id is not a real one starts the page again instead of reaching the query', async () => {
  const id = '019a0000-0000-7000-8000-000000000001';
  expect(decodeCursor(encodeCursor('2026-12-01 10:20:30.123456+00', id))).toEqual({ createdAt: '2026-12-01 10:20:30.123456+00', id });
  expect(decodeCursor(encodeCursor('2026-02-30 00:00:00+00', id))).toBeNull();
  expect(decodeCursor(encodeCursor('2026-12-01 00:00:00+00', '-'.repeat(36)))).toBeNull();
  const page = await readModlogPage({ limit: 5, cursor: encodeCursor('2026-02-30 00:00:00+00', id) }, { viewer: null });
  expect(page.entries).toEqual([]);
  expect(page.from).toBe(1);
});
