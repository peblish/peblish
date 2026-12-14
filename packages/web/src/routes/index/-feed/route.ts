import { redirect } from '@tanstack/react-router';
import { DEFAULT_LOCALE } from '../../../i18n/negotiate.ts';
import type { MessageKey } from '../../../i18n/translate.ts';
import { ownTitle, pageTitle, rootTitleData } from '../../../shell/title.ts';
import feedCss from './feed.css?url';
import { feedPending } from './feed-pending.tsx';
import { loadFeed } from './load.ts';
import { defaultPageSize } from '@peblish/core/feeds/input';
import { isGrowth, isOnScreen, keptHolds, landedDepth, startRead } from './reads.ts';
import { depth, parseFeedSearch, resolveFeedSearch, type FeedSearch } from './search.ts';
import { alwaysFresh } from '../../../shell/kept-pages.ts';
import { feedPaths } from '../../../shell/paths.ts';
import { atomLink } from '../../-atom/link.ts';
import { feedTitleKeys, type FeedRoute } from './names.ts';
import { askedNow } from './votes.ts';

// What the four feed routes share, so each route file is its path, its feed and its title.

/**
 * A feed route's options: lenient search, the page's style and its loading host, and a loader keyed by the
 * sort, period and cursor, which reads as many rows as the address's `n` asks for. `n` is not a dep: the list
 * grows it in place as it loads more (replacing its own history entry), which must load nothing again; any
 * load of the entry (Back, Forward, a reload) reads that many. Such a load waits for the loader's answer
 * (`blocking`), as a first visit does, instead of drawing the router's kept copy while it reloads: no row
 * shows that the server has not just sent, and the router puts the scroll position back once they are all
 * there. The router's abort signal goes with the request, so a load the reader has left is given up.
 *
 * Which navigations read the list again (`shouldReload`): never the list's own growth of `n`; always the list
 * on screen, opened again (the sidebar's link to the feed shown, a quick Back while a post it opened still loads);
 * and another entry only when the router's kept or preloaded answer for it (router.tsx) is no longer fresh or
 * holds fewer rows than its address asks for, since `n` is not a dep and a Back to an entry the list grew must
 * draw every row it had. While a read of the list is out, the list draws none of its rows (reads.ts); a preload
 * (shell/client-links.ts) is not such a read, as it is never for the list on screen.
 */
export function feedRoute(feed: FeedRoute, title?: MessageKey<'shell'>) {
  return {
    validateSearch: parseFeedSearch,
    loaderDeps: ({ search }: { search: FeedSearch }) => resolveFeedSearch(search),
    shouldReload: ({
      deps,
      location,
      cause,
    }: {
      deps: ReturnType<typeof resolveFeedSearch>;
      location: { pathname: string; search: { n?: unknown } };
      cause: 'enter' | 'stay' | 'preload';
    }) => {
      const n = depth(location.search.n) ?? defaultPageSize;
      if (isGrowth(location.pathname, deps, n)) return false;
      if (cause === 'stay' || isOnScreen(location.pathname, deps)) return true;
      // Undefined: the router's own rule, by the kept answer's age (staleTime, preloadStaleTime).
      return keptHolds(location.pathname, deps, n) ? undefined : true;
    },
    loader: {
      handler: async ({
        deps,
        location,
        abortController,
        preload,
      }: {
        deps: ReturnType<typeof resolveFeedSearch>;
        location: { pathname: string; search: { n?: unknown } };
        abortController: AbortController;
        preload: boolean;
      }) => {
        const asked = askedNow();
        const n = depth(location.search.n);
        const end = preload ? () => undefined : startRead(location.pathname, deps, asked);
        try {
          const data = await loadFeed({
            data: { feed, sort: deps.sort, period: deps.period, ...(deps.cursor ? { cursor: deps.cursor } : {}), ...(n ? { n } : {}) },
            signal: abortController.signal,
          });
          // A read the reader has left lands nowhere: the list it was for keeps no wait for it.
          end(!abortController.signal.aborted);
          if (!abortController.signal.aborted) landedDepth(location.pathname, deps, n ?? defaultPageSize);
          // When it was asked for: a vote acknowledged after that may be missing from it (votes.ts).
          return { ...data, asked };
        } finally {
          end(false);
        }
      },
      staleReloadMode: 'blocking' as const,
    },
    head: (context: { match: { status: string }; matches: readonly { routeId: string; loaderData?: unknown }[] }) => {
      const { locale, site } = rootTitleData(context.matches.find((match) => match.routeId === '__root__')?.loaderData, DEFAULT_LOCALE);
      // Home and Local are the same for everyone, so they have an Atom feed; Subscribed and Moderating do not.
      const atom = feed === 'home' || feed === 'local' ? [atomLink(pageTitle(locale, site, feedTitleKeys[feed]), feedPaths[feed])] : [];
      return {
        // Home keeps the root's title for `/` (shell/title.ts); the others are named for their feed.
        meta: ownTitle(context, title && pageTitle(locale, site, title)),
        links: [{ rel: 'stylesheet', href: feedCss }, ...atom],
      };
    },
    pendingComponent: feedPending(feed),
    // A moderator's working list always loads fresh (shell/kept-pages.ts); its loader already waits for its answer.
    ...(feed === 'moderating' ? alwaysFresh : {}),
    // The feed draws its own view header, with its name and the Sort and View menus (feed-page.tsx).
    staticData: { viewHeader: 'own' as const },
  };
}

/**
 * The old addresses of All and Popular (`/all`, `/popular`): a permanent redirect to Home, with the
 * query string as it came (a sort, a Top period, even a cursor of All, which is Home's own feed). A fresh
 * object for each route, as the router writes into the options it is given.
 */
export const feedRedirect = () => ({
  beforeLoad: ({ location }: { location: { searchStr: string } }) => {
    throw redirect({ href: `${feedPaths.home}${location.searchStr}`, statusCode: 301 });
  },
});
