import type { SyndicationSubject } from '@peblish/core/feeds/syndication';

// Finished feed documents in this process's memory for a short while, so a burst of readers costs one
// read and one render (answer.ts). A render in progress is kept too, so readers who miss at once share
// it. Only found feeds stay: an unknown address is read again each time and never keeps a place. Pure
// apart from the clock it is given.

export type CachedFeed = { xml: string; etag: string };

/**
 * PEBLISH_FEED_CACHE_SECONDS as a lifetime: a whole number of seconds, 0 or more, else the default
 * minute (so `60s` or `-1` is not a lifetime that keeps documents nobody is served).
 */
export const cacheSeconds = (raw: string | undefined): number => (raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : 60);

/**
 * The subject a feed address names, as a key that needs no database: every spelling the reads
 * resolve to the same community or person gives the same key, so another form of an address makes
 * no new entry (a query string never reaches it). A community's name and host match in any case
 * (findCommunityId); a person's host does, and a local person's name too (one local name per case,
 * actors_local_name_unique), but two remote names may differ only in case (readProfile), so theirs
 * keeps its case. A host that is this instance's own is the local form.
 */
export function subjectKey(subject: SyndicationSubject, localHost: string): string {
  if (subject.kind === 'home' || subject.kind === 'local') return subject.kind;
  // readProfile takes one leading @; findCommunityId takes none, so `@news` stays a different (unknown) address.
  const handle = subject.kind === 'person' && subject.handle.startsWith('@') ? subject.handle.slice(1) : subject.handle;
  const at = handle.lastIndexOf('@');
  const name = at < 0 ? handle : handle.slice(0, at);
  const host = at < 0 ? null : handle.slice(at + 1).toLowerCase();
  // A name with an @ of its own names nothing; it keeps its host, so it never shares a found subject's key.
  const local = host === null || (host === localHost.toLowerCase() && !name.includes('@'));
  const key = subject.kind === 'community' || local ? name.toLowerCase() : name;
  return `${subject.kind}:${local ? key : `${key}@${host}`}`;
}

type Entry = { feed: Promise<CachedFeed | null>; until: number; characters: number };

/**
 * A map of documents, each kept for `lifetimeMs` from the moment its read started and, past
 * `maxCharacters` in all, the oldest first forgotten. A lifetime of 0 keeps nothing.
 */
export function feedCache({
  lifetimeMs,
  maxCharacters,
  now = Date.now,
}: {
  lifetimeMs: number;
  maxCharacters: number;
  now?: () => number;
}) {
  const entries = new Map<string, Entry>();
  let characters = 0;
  const forget = (key: string, only?: Entry) => {
    const entry = entries.get(key);
    if (!entry || (only && entry !== only)) return;
    characters -= entry.characters;
    entries.delete(key);
  };
  const fresh = (key: string): Entry | undefined => {
    const entry = entries.get(key);
    if (entry && entry.until > now()) return entry;
    forget(key);
    return undefined;
  };
  return {
    /** The document kept for `key`, or the render that will be it, while it is fresh. */
    get(key: string): Promise<CachedFeed | null> | undefined {
      return fresh(key)?.feed;
    },
    /**
     * The fresh document for `key`, else `read`'s, kept from now. It settles into the entry only if the
     * entry is still its own, so an older read that ends last never replaces a newer one; a feed not
     * found, or a read that fails, leaves nothing.
     */
    load(key: string, read: () => Promise<CachedFeed | null>): Promise<CachedFeed | null> {
      const held = fresh(key);
      if (held) return held.feed;
      const entry: Entry = { feed: read(), until: now() + lifetimeMs, characters: 0 };
      if (lifetimeMs <= 0) return entry.feed;
      forget(key);
      entries.set(key, entry);
      entry.feed.then(
        (feed) => {
          if (entries.get(key) !== entry) return;
          if (!feed || feed.xml.length > maxCharacters) return forget(key, entry);
          entry.characters = feed.xml.length;
          characters += entry.characters;
          // A Map iterates in insertion order, so the first key is the oldest.
          for (const [oldest] of entries) {
            if (characters <= maxCharacters) break;
            forget(oldest);
          }
        },
        () => forget(key, entry),
      );
      return entry.feed;
    },
    get size() {
      return entries.size;
    },
  };
}
