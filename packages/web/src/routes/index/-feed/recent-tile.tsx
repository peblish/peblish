import { Button } from '@peblish/ui/components/button';
import { RailPanel } from '@peblish/ui/components/rail-panel';
import { RecentPosts } from '@peblish/ui/components/recent-posts';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { translatePlural } from '../../../i18n/translate.ts';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { postPath } from '../../../shell/paths.ts';
import { clearRecent, recentKey, subscribeRecent } from '../../../shell/recent-posts.ts';
import { readRows, recentRows, subscribeRows } from './recent-rows.ts';

// The feeds' Recent posts tile, loaded only once the browser holds a list (feed-page.tsx: RecentPostsTile). The
// rail's copy and the info panel's are one tile: they share the rows read once (recent-rows.ts), and Clear
// empties the list both draw.

/** What can take focus (a Mux Button or Link is a native button or link). */
const focusable = 'a[href], button:not([disabled])';

/**
 * Clear removes the tile, its own button with it, so focus goes first to the last control before the tile in what
 * holds it (the rail, or the info panel's popover or sheet, which stays usable and still gives focus back to its
 * button): the feed tile's Browse communities.
 */
function clearFrom(button: HTMLElement) {
  const tile = button.closest('section');
  const holder = tile?.parentElement?.closest('[role="dialog"], aside');
  const before =
    tile && holder
      ? [...holder.querySelectorAll<HTMLElement>(focusable)].filter(
          (element) => tile.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING,
        )
      : [];
  before.at(-1)?.focus();
  clearRecent();
}

/**
 * The tile, for `viewer`. `reads`: this copy reads the rows when it mounts (the rail's, mounted with the page
 * whether or not it shows); the info panel's draws what that read. Nothing shows until rows have arrived, and
 * nothing once none is left.
 */
export default function RecentPostsPanel({ viewer, reads }: { viewer: string; reads: boolean }) {
  const { t, locale } = useTranslate();
  const key = useSyncExternalStore(
    subscribeRecent,
    () => recentKey(viewer),
    () => '',
  );
  const ids = useMemo(() => (key ? key.split(',') : []), [key]);
  const latest = useSyncExternalStore(subscribeRows, recentRows, () => null);
  const known = latest?.viewer === viewer ? latest : null;

  // Once per page, and again for a post opened since that the last answer was not asked about.
  const fresh = useRef(true);
  useEffect(() => {
    if (!reads || ids.length === 0) return;
    if (fresh.current || ids.some((id) => !known?.asked.has(id))) void readRows(viewer, ids);
    fresh.current = false;
  }, [reads, viewer, ids, known]);

  const posts = ids.flatMap((id) => {
    const post = known?.posts.get(id);
    return post ? [{ ...post, href: postPath(post.id) }] : [];
  });
  if (!known || posts.length === 0) return null;
  return (
    <RailPanel
      title={t('feeds', 'recent.title')}
      action={
        <Button variant="ghost" size="sm" onActivate={({ target }) => clearFrom(target)}>
          {t('feeds', 'recent.clear')}
        </Button>
      }
    >
      <RecentPosts
        posts={posts}
        locale={locale}
        now={new Date(known.now)}
        labels={{
          nsfw: t('ui', 'post.nsfw'),
          nsfl: t('ui', 'post.nsfl'),
          points: (count) => translatePlural(locale, 'feeds', 'recent.points', count),
          comments: (count) => translatePlural(locale, 'ui', 'post.comments', count),
          more: t('feeds', 'recent.more'),
          fewer: t('feeds', 'recent.fewer'),
        }}
      />
    </RailPanel>
  );
}
