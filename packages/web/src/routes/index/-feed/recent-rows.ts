import { pruneRecent } from '../../../shell/recent-posts.ts';
import { loadRecentPosts, type RecentPost } from './recent.ts';

// The rows the Recent posts tile draws (recent-tile.tsx), shared by its copy in the rail and in the info panel:
// the last answer of the server's read, and the read on its way.

export type RecentRows = { viewer: string; asked: ReadonlySet<string>; posts: ReadonlyMap<string, RecentPost>; now: string };

let answer: RecentRows | null = null;
let asking: string | null = null;
const listeners = new Set<() => void>();

export const recentRows = () => answer;

export function subscribeRows(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Reads `ids` for `viewer` fresh, once at a time for the same list. Only an answer prunes the list (the ids it
 * left out), and only the answer to the latest read: one overtaken by another read lands nowhere. A failed or
 * aborted read changes nothing, neither the list nor the rows drawn.
 */
export async function readRows(viewer: string, ids: readonly string[]) {
  const key = `${viewer}:${ids.join(',')}`;
  if (asking === key) return;
  asking = key;
  try {
    const { posts, now } = await loadRecentPosts({ data: { ids: [...ids] } });
    if (asking !== key) return;
    pruneRecent(
      viewer,
      ids,
      posts.map(({ id }) => id),
    );
    answer = { viewer, asked: new Set(ids), posts: new Map(posts.map((post) => [post.id, post])), now };
    for (const listener of listeners) listener();
  } catch {
    // Kept as it was; the next visit to a feed asks again.
  } finally {
    if (asking === key) asking = null;
  }
}
