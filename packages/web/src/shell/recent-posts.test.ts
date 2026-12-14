import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { clearRecent, pruneRecent, readRecent, recentKey, recordRecent, scopeRecent, subscribeRecent } from './recent-posts.ts';

// The browser's recently viewed posts (recent-posts.ts). The tests run in Node, which has no
// localStorage: each gets a fake one.
function fakeStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (name: string) => items.get(name) ?? null,
    setItem: (name: string, value: string) => void items.set(name, value),
    removeItem: (name: string) => void items.delete(name),
  };
}

let storage: ReturnType<typeof fakeStorage>;
beforeEach(() => {
  storage = fakeStorage();
  vi.stubGlobal('localStorage', storage);
});
afterEach(() => vi.unstubAllGlobals());

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = (viewer: string) => readRecent(viewer).map((entry) => entry.id);
const ann = 'actor-ann';
const bob = 'actor-bob';

test('newest first, a revisit moves the post to the front once, and at most ten are kept', () => {
  for (let n = 1; n <= 12; n += 1) recordRecent(ann, id(n), n);
  expect(ids(ann)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map(id));
  recordRecent(ann, id(7), 13);
  expect(ids(ann)).toEqual([7, 12, 11, 10, 9, 8, 6, 5, 4, 3].map(id));
  expect(readRecent(ann)[0]).toEqual({ id: id(7), at: 13 });
  expect(recentKey(ann)).toBe([7, 12, 11, 10, 9, 8, 6, 5, 4, 3].map(id).join(','));
  // Only an id that is a post's: anything else records nothing.
  recordRecent(ann, 'not-a-post');
  expect(ids(ann)).toHaveLength(10);
});

test('a list is its viewer’s alone: another viewer finds nothing, and the next write or scope drops it', () => {
  recordRecent(ann, id(1));
  expect(ids(bob)).toEqual([]);
  expect(ids('')).toEqual([]);
  // Signing out (the next page loads signed out) clears it.
  scopeRecent('');
  expect(storage.items.size).toBe(0);

  recordRecent(ann, id(1));
  recordRecent(bob, id(2));
  expect(ids(bob)).toEqual([id(2)]);
  expect(ids(ann)).toEqual([]);
});

test('a signed-out list carries over to the person who signs in, and is theirs from then on', () => {
  recordRecent('', id(1));
  expect(ids(ann)).toEqual([id(1)]);
  scopeRecent(ann);
  expect(JSON.parse(storage.items.get('pb-recent-posts')!).viewer).toBe(ann);
  expect(ids('')).toEqual([]);
  expect(ids(bob)).toEqual([]);
  // Recording without a scope first takes it over too.
  clearRecent();
  recordRecent('', id(1));
  recordRecent(bob, id(2));
  expect(ids(bob)).toEqual([id(2), id(1)]);
});

test('a read prunes only the ids it was asked about and did not return', () => {
  for (const n of [1, 2, 3, 4]) recordRecent(ann, id(n), n);
  // id(4) was recorded after the read was asked for: kept.
  pruneRecent(ann, [id(3), id(2), id(1)], [id(3), id(1)]);
  expect(ids(ann)).toEqual([4, 3, 1].map(id));
  // A read for someone else's list, or after Clear, writes nothing back.
  pruneRecent(bob, [id(4)], []);
  expect(ids(ann)).toEqual([4, 3, 1].map(id));
  clearRecent();
  pruneRecent(ann, [id(4)], []);
  expect(storage.items.size).toBe(0);
});

test('missing or unreadable data is an empty list, and scope removes what cannot be read', () => {
  expect(ids(ann)).toEqual([]);
  for (const raw of [
    'not json',
    '[]',
    '{"viewer":1,"posts":[]}',
    `{"viewer":"${ann}","posts":[{"id":"x","at":1}]}`,
    `{"viewer":"${ann}","posts":[{"id":"${id(1)}"}]}`,
  ]) {
    storage.items.set('pb-recent-posts', raw);
    expect(ids(ann), raw).toEqual([]);
    scopeRecent(ann);
    expect(storage.items.size, raw).toBe(0);
  }
  // More than ten stored (an older or edited list) reads as the newest ten.
  const posts = Array.from({ length: 12 }, (_, n) => ({ id: id(n), at: n }));
  storage.items.set('pb-recent-posts', JSON.stringify({ viewer: ann, posts }));
  expect(ids(ann)).toHaveLength(10);
});

test('storage that throws leaves the list empty and breaks nothing', () => {
  const boom = () => {
    throw new DOMException('blocked', 'SecurityError');
  };
  vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom });
  expect(() => recordRecent(ann, id(1))).not.toThrow();
  expect(ids(ann)).toEqual([]);
  expect(() => scopeRecent('')).not.toThrow();
  expect(() => clearRecent()).not.toThrow();
  // A page whose localStorage accessor itself throws.
  vi.stubGlobal('localStorage', undefined);
  expect(ids(ann)).toEqual([]);
  expect(() => recordRecent(ann, id(1))).not.toThrow();
});

test('a change reaches this tab’s subscribers', () => {
  const heard = vi.fn();
  const stop = subscribeRecent(heard);
  recordRecent(ann, id(1));
  clearRecent();
  stop();
  recordRecent(ann, id(2));
  expect(heard).toHaveBeenCalledTimes(2);
});
