import { createRouter, type AnyRoute } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { PageError } from './shell/error-page.tsx';
import { KEEP_MS } from './shell/kept-pages.ts';
import { logRouteFailure } from './shell/route-failure.ts';

/** Routes whose server-side onError already hides the cause (the route objects outlive each request's router). */
const guarded = new WeakSet<AnyRoute>();

/**
 * On the server, a route's failure (loader, beforeLoad, search or params) is logged, without
 * anything the visitor typed (shell/route-failure.ts), and replaced
 * with a bare error before the router stores it: the stored error is serialised into the page
 * for hydration, and its message (a database address, a validation dump) is not for visitors.
 * The page still renders PageError with a 5xx status. Redirects and not-found never reach onError.
 */
function hideServerErrors(routes: readonly AnyRoute[]): void {
  for (const route of routes) {
    if (guarded.has(route)) continue;
    guarded.add(route);
    const own = route.options.onError;
    route.options.onError = (error: unknown) => {
      own?.(error);
      logRouteFailure(route.id, error);
      throw new Error('route failed');
    };
  }
}

export function getRouter() {
  // Scroll restoration, except at hydration. The server's page carries the router's inline
  // script, which puts the page where it was (or at the top, or at the #fragment) before the first
  // paint; the router would do it again on its first render, and by then a person may have
  // scrolled: the page jumped back, and a press made while it hydrated was released over
  // whatever had moved under the pointer, so it was lost. The server asks too (whether to print
  // the script), and gets true.
  //
  // The router saves a position only for what it saw scroll since its last render, and it has just
  // forgotten that list when it asks: one scroll event on the document puts the window back on it,
  // so the position kept here is the one Back returns to, even if the reader does not scroll again.
  let hydrating = typeof document !== 'undefined';
  const scrollRestoration = () => {
    if (!hydrating) return true;
    hydrating = false;
    document.dispatchEvent(new Event('scroll'));
    return false;
  };
  const router = createRouter({
    routeTree,
    scrollRestoration,
    defaultErrorComponent: PageError,
    // A page whose data is not back within 150 ms shows its loading host (a skeleton in the frame) at once, and
    // keeps it at least 200 ms once shown, so a load that ends just after it appears does not flash it. The window's
    // scroll while a host stands in is not recorded as the reader's place (useScrollKeptThroughLoading).
    defaultPendingMs: 150,
    defaultPendingMinMs: 200,
    // A page's data serves a return to it for 30 s, and a hover's preload the click after it (shell/kept-pages.ts);
    // a few routes always load fresh (alwaysFresh), and a change the viewer makes drops what is kept.
    defaultStaleTime: KEEP_MS,
    defaultPreloadStaleTime: KEEP_MS,
  });
  if (router.isServer) hideServerErrors(Object.values(router.routesById));
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
