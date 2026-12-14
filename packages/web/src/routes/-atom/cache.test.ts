import { describe, expect, test } from 'vitest';
import { cacheSeconds, feedCache, subjectKey, type CachedFeed } from './cache.ts';

// The feed documents a process keeps: one key per subject however its address is spelled, each
// document for its lifetime from its read's start, one read for readers who miss at once, a newer
// read never replaced by an older one, and never more than the size bound in all.

describe('subjectKey', () => {
  const key = (kind: 'community' | 'person', handle: string) => subjectKey({ kind, handle }, 'Feddit.test');

  test('Home and Local are themselves', () => {
    expect(subjectKey({ kind: 'home' }, 'feddit.test')).toBe('home');
    expect(subjectKey({ kind: 'local' }, 'feddit.test')).toBe('local');
  });

  test("a community's name and host in any case, and its local host, are one key", () => {
    for (const handle of ['news', 'NEWS', 'news@feddit.test', 'News@FEDDIT.TEST'])
      expect(key('community', handle), handle).toBe('community:news');
    expect(key('community', 'Tech@Lemmy.Test')).toBe('community:tech@lemmy.test');
    // findCommunityId reads no leading @, so it is no other form of `news`; nor is a remote handle with the local host after it.
    expect(key('community', 'tech@lemmy.test@feddit.test')).not.toBe('community:tech@lemmy.test');
    expect(key('community', '@news')).not.toBe('community:news');
  });

  test("a local person's name in any case, with or without @ or the local host; a remote name keeps its case", () => {
    for (const handle of ['juniper', '@Juniper', 'JUNIPER@feddit.test']) expect(key('person', handle), handle).toBe('person:juniper');
    expect(key('person', '@Pell@Quay.Example')).toBe('person:Pell@quay.example');
    expect(key('person', 'pell@quay.example')).not.toBe(key('person', 'Pell@quay.example'));
  });
});

describe('cacheSeconds', () => {
  test('a whole number of seconds, 0 or more; anything else is the default minute', () => {
    expect([undefined, '', '60s', '-1', '1.5', ' 5'].map(cacheSeconds)).toEqual([60, 60, 60, 60, 60, 60]);
    expect(['0', '30', '3600'].map(cacheSeconds)).toEqual([0, 30, 3600]);
  });
});

describe('feedCache', () => {
  const feed = (xml: string) => ({ xml, etag: `W/"${xml}"` });
  /** A read that ends when the test says. */
  const later = () => {
    let end!: (feed: CachedFeed | null) => void;
    let fail!: (error: Error) => void;
    const promise = new Promise<CachedFeed | null>((resolve, reject) => ((end = resolve), (fail = reject)));
    return { read: () => promise, end, fail };
  };
  const settled = () => new Promise((resolve) => setTimeout(resolve));

  test('keeps a document for its lifetime from the start of its read', async () => {
    let clock = 0;
    const cache = feedCache({ lifetimeMs: 60_000, maxCharacters: 100, now: () => clock });
    const slow = later();
    void cache.load('home', slow.read);
    clock = 10_000;
    slow.end(feed('a'));
    await settled();
    clock = 59_999;
    expect(await cache.get('home')).toEqual(feed('a'));
    clock = 60_000;
    expect(cache.get('home')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  test('readers who miss at once share one read', async () => {
    const cache = feedCache({ lifetimeMs: 60_000, maxCharacters: 100, now: () => 0 });
    const pending = later();
    let reads = 0;
    const read = () => ((reads += 1), pending.read());
    const both = Promise.all([cache.load('home', read), cache.load('home', read)]);
    pending.end(feed('a'));
    expect(await both).toEqual([feed('a'), feed('a')]);
    expect(reads).toBe(1);
  });

  test('an older read that ends last never replaces a newer one', async () => {
    let clock = 0;
    const cache = feedCache({ lifetimeMs: 60_000, maxCharacters: 100, now: () => clock });
    const older = later();
    const newer = later();
    void cache.load('home', older.read);
    clock = 60_000;
    void cache.load('home', newer.read);
    newer.end(feed('new'));
    older.end(feed('old'));
    await settled();
    expect(await cache.get('home')).toEqual(feed('new'));
  });

  test('a feed not found, or a read that fails, leaves nothing', async () => {
    const cache = feedCache({ lifetimeMs: 60_000, maxCharacters: 100, now: () => 0 });
    expect(await cache.load('community:nobody', async () => null)).toBeNull();
    const failing = later();
    const failed = cache.load('home', failing.read);
    failing.fail(new Error('down'));
    await expect(failed).rejects.toThrow('down');
    await settled();
    expect(cache.size).toBe(0);
  });

  test('past its size, forgets the oldest first, and never keeps a document larger than the whole', async () => {
    const cache = feedCache({ lifetimeMs: 60_000, maxCharacters: 10, now: () => 0 });
    const put = (key: string, xml: string) => cache.load(key, async () => feed(xml));
    await put('a', '1234');
    await put('b', '1234');
    await put('c', '12345');
    await settled();
    expect([cache.get('a'), await cache.get('b'), await cache.get('c')]).toEqual([undefined, feed('1234'), feed('12345')]);
    await cache.load('d', async () => feed('12345678901'));
    await settled();
    expect(cache.get('d')).toBeUndefined();
  });

  test('a lifetime of 0 keeps nothing', async () => {
    const cache = feedCache({ lifetimeMs: 0, maxCharacters: 100 });
    expect(await cache.load('home', async () => feed('a'))).toEqual(feed('a'));
    expect(cache.get('home')).toBeUndefined();
  });
});
