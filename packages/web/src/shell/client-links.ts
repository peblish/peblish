import { useRouter, type AnyRouter } from '@tanstack/react-router';
import { useEffect } from 'react';

/**
 * Opens `href` through the router when it is one of the app's pages, and with a page load when
 * it is not (an API path, a file, a page the router does not know yet, which then answers 404
 * itself). A `#` link to this same page (the skip link, a Mux Link) moves to its target as the
 * browser does for a plain link: scrolled to, and focused when it can take focus.
 */
export function openInRouter(router: AnyRouter, href: string): void {
  const url = new URL(href, window.location.href);
  if (href.startsWith('#')) {
    window.location.hash = url.hash;
    document.getElementById(decodeURIComponent(url.hash.slice(1)))?.focus();
    return;
  }
  const [, , found] = router.getMatchedRoutes(url.pathname);
  if (url.origin !== window.location.origin || !found) window.location.assign(href);
  else void router.navigate({ href: url.pathname + url.search + url.hash });
}

/** The app's own link under `target`, one the router opens: not a new tab's, a download's or a same-page `#` link. */
function appLink(target: EventTarget | null): HTMLAnchorElement | null {
  const link = target instanceof Element ? target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement)) return null;
  const opens = link.getAttribute('target');
  if (link.getAttribute('href')?.startsWith('#') || (opens && opens !== '_self') || link.hasAttribute('download')) return null;
  return link.origin === window.location.origin ? link : null;
}

/** How long a pointer rests on a link before its page's data is fetched ahead (a row passing under a still pointer as the page scrolls is quicker). */
export const PRELOAD_REST_MS = 250;
/** For this long after the page scrolls, hovering fetches nothing: the rows moved under the pointer, it did not choose them. */
const SCROLL_QUIET_MS = 200;

/**
 * The address to fetch ahead for `link`, or null: another page of the app's, none of whose routes opts out
 * (`preload: false`, from takesOnce in kept-pages.ts: a loader that uses up or spends something). The route's
 * beforeLoad would run for a preload even then, so it is refused here, before the router is asked.
 */
function preloadable(router: AnyRouter, link: HTMLAnchorElement): URL | null {
  const url = new URL(link.href);
  if (url.pathname === window.location.pathname) return null;
  const [branch, , found] = router.getMatchedRoutes(url.pathname);
  if (!found || branch.some((route) => route.options.preload === false)) return null;
  return url;
}

/** Fetches the data of `link`'s page ahead, if it may be (preloadable). `href` is the address; `to` only satisfies the type. */
function preloadLink(router: AnyRouter, link: HTMLAnchorElement): void {
  const url = preloadable(router, link);
  if (url) router.preloadRoute({ to: url.pathname, href: url.pathname + url.search }).catch(() => undefined);
}

/**
 * Plain `<a href>` links in the app's own components (post cards, comments, the sidebar) go
 * through the router like Mux UI links do, with one listener for the whole page instead of a
 * router link in every row. Left to the browser: modified clicks (new tab), links that open
 * elsewhere or download, and same-page `#` links.
 *
 * The same listeners fetch a page's data ahead when the viewer shows intent, as the router's own links do with
 * `preload="intent"`: a mouse resting on a link for PRELOAD_REST_MS, or a finger touching it. The router keeps
 * what it fetched for the click (preloadStaleTime, router.tsx); a preload that redirects or fails shows nothing.
 */
export function useClientLinks(): void {
  const router = useRouter();
  useEffect(() => {
    let resting: ReturnType<typeof setTimeout> | undefined;
    let scrolledAt = 0;
    const stopResting = () => clearTimeout(resting);
    const preload = (link: HTMLAnchorElement) => preloadLink(router, link);
    function onClick(event: MouseEvent) {
      stopResting();
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = appLink(event.target);
      if (!link) return;
      event.preventDefault();
      openInRouter(router, link.href);
    }
    function onPointerOver(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      const link = appLink(event.target);
      // Moving within one link keeps its wait; moving onto another starts a new one.
      if (link && link.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) return;
      stopResting();
      if (!link || Date.now() - scrolledAt < SCROLL_QUIET_MS) return;
      resting = setTimeout(() => preload(link), PRELOAD_REST_MS);
    }
    function onPointerOut(event: PointerEvent) {
      const link = appLink(event.target);
      if (link && !link.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) stopResting();
    }
    function onScroll() {
      scrolledAt = Date.now();
      stopResting();
    }
    function onTouchStart(event: TouchEvent) {
      const link = appLink(event.target);
      if (link) preload(link);
    }
    document.addEventListener('click', onClick);
    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    return () => {
      stopResting();
      document.removeEventListener('click', onClick);
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('scroll', onScroll, { capture: true });
      document.removeEventListener('touchstart', onTouchStart);
    };
  }, [router]);
}
