import { getRouteApi } from '@tanstack/react-router';
import { useEffect } from 'react';

// The posts this browser opened lately, newest first, for the feeds' Recent posts tile
// (routes/index/-feed/recent-tile.tsx). Kept in localStorage only: post ids and when they were
// opened, never sent anywhere but in the tile's own read of them. The list belongs to the viewer
// it was recorded for (an actor id, or '' signed out): another viewer finds nothing and the next
// write or scopeRecent drops it, so signing out clears it; a signed-out list carries over to the
// person who signs in. Storage can be blocked or throw (private windows, cleared site data): the
// list is then empty and nothing breaks. Changes reach this tab's tiles, not other tabs.

const KEY = 'pb-recent-posts';
export const recentMax = 10;

export type RecentEntry = { id: string; at: number };
type Saved = { viewer: string; posts: RecentEntry[] };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isEntry = (value: unknown): value is RecentEntry =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  'at' in value &&
  typeof value.id === 'string' &&
  uuid.test(value.id) &&
  typeof value.at === 'number' &&
  Number.isFinite(value.at);

/** What storage holds: a list, nothing (null), or something unreadable ('corrupt'). */
function load(): Saved | null | 'corrupt' {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('viewer' in value) || !('posts' in value)) return 'corrupt';
    const { viewer, posts } = value;
    if (typeof viewer !== 'string' || !Array.isArray(posts) || !posts.every(isEntry)) return 'corrupt';
    return { viewer, posts: posts.slice(0, recentMax) };
  } catch {
    return 'corrupt';
  }
}

const listeners = new Set<() => void>();

function save(saved: Saved | null) {
  try {
    if (saved && saved.posts.length > 0) localStorage.setItem(KEY, JSON.stringify(saved));
    else localStorage.removeItem(KEY);
  } catch {
    // Blocked storage: nothing is kept.
  }
  for (const listener of listeners) listener();
}

export function subscribeRecent(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The list `viewer` may see: their own, or a signed-out one they will take over. Reads only. */
export function readRecent(viewer: string): RecentEntry[] {
  const saved = load();
  return saved && saved !== 'corrupt' && (saved.viewer === viewer || saved.viewer === '') ? saved.posts : [];
}

/** The ids `viewer` may see, joined: a stable snapshot for useSyncExternalStore ('' when there are none). */
export const recentKey = (viewer: string) =>
  readRecent(viewer)
    .map(({ id }) => id)
    .join(',');

/** Drops a list that is not `viewer`'s (or cannot be read) and takes over a signed-out one; every page runs it (viewer-sync.ts). */
export function scopeRecent(viewer: string) {
  const saved = load();
  if (saved === null || (saved !== 'corrupt' && saved.viewer === viewer)) return;
  save(saved !== 'corrupt' && saved.viewer === '' ? { viewer, posts: saved.posts } : null);
}

/** `id` opened now: first in the list, once, at most recentMax kept. */
export function recordRecent(viewer: string, id: string, now = Date.now()) {
  if (!uuid.test(id)) return;
  const posts = readRecent(viewer).filter((entry) => entry.id !== id);
  save({ viewer, posts: [{ id, at: now }, ...posts].slice(0, recentMax) });
}

/** After a read of `asked` answered with `kept`: the asked ids it left out are dropped, and nothing else. */
export function pruneRecent(viewer: string, asked: readonly string[], kept: readonly string[]) {
  const posts = readRecent(viewer);
  const next = posts.filter(({ id }) => !asked.includes(id) || kept.includes(id));
  if (next.length !== posts.length) save({ viewer, posts: next });
}

export const clearRecent = () => save(null);

const root = getRouteApi('__root__');

/** Records the post a page shows once it is on screen (never from a loader: the router preloads on hover). Null records nothing. */
export function useRecordRecent(postId: string | null) {
  const viewer = root.useLoaderData().session?.actorId ?? '';
  useEffect(() => {
    if (postId) recordRecent(viewer, postId);
  }, [viewer, postId]);
}
