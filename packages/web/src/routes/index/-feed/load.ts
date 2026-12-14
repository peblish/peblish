import { defaultPageSize, maxDepth, Period, Sort, type FeedName } from '@peblish/core/feeds/input';
import { feedHasPosts, readFeedSnapshot } from '@peblish/core/feeds/read';
import type { Viewer } from '@peblish/core/posts/read';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { pageSession } from '../../../server/auth.ts';
import { createMarkdownRenderer } from '../../../server/markdown.ts';
import { feedItem, type FeedItem } from './items.ts';
import { feedRoutes, routeFeed } from './names.ts';
import { input } from '../../../server/input.ts';

/**
 * A feed page for the route loader (a server function: it runs on the server for a document
 * request and over fetch for a client-side navigation), and each batch the list loads after it.
 * `home` is the front page, All as everyone sees it. The reply depends on who asks (their blocks,
 * their votes), so it is private (pageSession says so). Subscribed and Moderating without a viewer
 * are answered with `signIn: true` and no posts.
 *
 * `n` is how many rows to read (one batch when absent), in one read of the feed in one snapshot (readFeed's own
 * query, conditions and views), so a reader who comes back to row 200 gets them fresh in one answer, each post once.
 */
export const loadFeed = createServerFn({ method: 'GET' })
  .validator(
    input(
      type({
        feed: type.enumerated(...feedRoutes),
        sort: Sort,
        period: Period,
        'cursor?': 'string <= 400',
        'n?': type('number.integer % 20').atLeast(defaultPageSize).atMost(maxDepth),
      }),
    ),
  )
  .handler(async ({ data }) => {
    const session = await pageSession();
    const viewer: Viewer = session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
    const feed = routeFeed(data.feed);
    const want = data.n ?? defaultPageSize;
    // `now` is the clock the card ages are printed against, so the server's text and the browser's hydrate the same.
    // `noLocalPosts`: Local is empty because this server has no posts of its own yet, not because of a sort or window.
    const base = { feed: data.feed, signedIn: viewer !== null, now: new Date().toISOString(), n: want, noLocalPosts: false };
    if (!viewer && (feed === 'subscribed' || feed === 'moderating')) return { ...base, signIn: true, items: [] as FeedItem[], next: null };

    // A first page leads with Home's or Local's pins (readFeedRows `pinned`); the rows after leave them out.
    const page = await readFeedSnapshot(
      { feed, sort: data.sort, period: data.period, cursor: data.cursor, limit: want, pinned: true },
      viewer,
    );
    // Remote pictures reach the viewer only through the signed proxy (decision 5): own-origin
    // URLs pass, remote ones are signed, anything else is null. An image post shows its image.
    const renderer = await createMarkdownRenderer();
    // Home and Local show Pinned for their own pins, a site admin's; Subscribed and Moderating a community's, as before.
    const sitePins = feed === 'all' || feed === 'local';
    const items = page.items.map((post) => feedItem(post, renderer.image, sitePins ? post.featuredLocal : post.featured));
    return { ...base, signIn: false, items, next: page.next, noLocalPosts: await noLocalPosts(data, feed, items.length, viewer) };
  });

export type FeedData = Awaited<ReturnType<typeof loadFeed>>;

/**
 * Whether an empty first page of Local means the server has no visible local posts at all. Hot, New, Old
 * and Top over all time read every visible post, so their empty first page says so already; only Top over
 * a bounded period asks the database again, for one row by the feed's own rules (feedHasPosts).
 */
async function noLocalPosts(
  request: { sort: Sort; period: Period; cursor?: string | undefined },
  feed: FeedName,
  found: number,
  viewer: Viewer,
) {
  if (feed !== 'local' || found > 0 || request.cursor) return false;
  if (request.sort !== 'top' || request.period === 'all') return true;
  return !(await feedHasPosts('local', viewer));
}
