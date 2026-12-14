import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readRecent, recordRecent } from '../../../shell/recent-posts.ts';

// The tile's shared read (recent-rows.ts): only the answer to the latest read prunes the list and shows rows; a
// failed read and one overtaken by another change nothing. The server's read is a stub each test answers by hand.

type Answer = { posts: { id: string }[]; now: string };
const pending = vi.hoisted(() => [] as { ids: string[]; resolve: (answer: Answer) => void; reject: (error: Error) => void }[]);
vi.mock('./recent.ts', () => ({
  loadRecentPosts: ({ data }: { data: { ids: string[] } }) =>
    new Promise<Answer>((resolve, reject) => pending.push({ ids: data.ids, resolve, reject })),
}));
const { readRows, recentRows } = await import('./recent-rows.ts');

const items = new Map<string, string>();
beforeEach(() => {
  items.clear();
  pending.length = 0;
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => items.get(name) ?? null,
    setItem: (name: string, value: string) => void items.set(name, value),
    removeItem: (name: string) => void items.delete(name),
  });
});
afterEach(() => vi.unstubAllGlobals());

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const viewer = 'actor-ann';
const stored = () => readRecent(viewer).map((entry) => entry.id);
const answer = (...ns: number[]): Answer => ({ posts: ns.map((n) => ({ id: id(n) })), now: '2026-12-10T00:00:00.000Z' });

test('a failed read leaves the list and the rows as they were', async () => {
  for (const n of [1, 2]) recordRecent(viewer, id(n), n);
  const read = readRows(viewer, [id(2), id(1)]);
  pending[0]!.reject(new Error('offline'));
  await read;
  expect(stored()).toEqual([id(2), id(1)]);
  expect(recentRows()).toBeNull();
});

test('only the latest read prunes: an answer overtaken by another lands nowhere', async () => {
  for (const n of [1, 2, 3]) recordRecent(viewer, id(n), n);
  const first = readRows(viewer, [id(2), id(1)]);
  const second = readRows(viewer, [id(3), id(2), id(1)]);
  // The first answer leaves everything out, but comes too late to count.
  pending[0]!.resolve(answer());
  await first;
  expect(stored()).toEqual([id(3), id(2), id(1)]);
  expect(recentRows()).toBeNull();
  // The latest answer prunes the one it left out, and its rows are drawn.
  pending[1]!.resolve(answer(3, 1));
  await second;
  expect(stored()).toEqual([id(3), id(1)]);
  expect([...recentRows()!.posts.keys()]).toEqual([id(3), id(1)]);
});
