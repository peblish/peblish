import { FieldLabelsProvider } from '@peblish/ui/components/field-problem';
import { ProseLabelsProvider } from '@peblish/ui/components/prose';
import { ToastProvider } from '@peblish/ui/components/toast';
import { LocaleProvider } from '@peblish/ui/locale';
import { typedTextScript } from '@peblish/ui/components/kept-value.ts';
import { rootThemeAttributes, systemSchemeScript } from '@peblish/ui/theme/root';
import muxCss from '@peblish/ui/styles.css?url';
import { HeadContent, Outlet, Scripts, createRootRoute, useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, type ReactNode } from 'react';
import { DEFAULT_LOCALE } from '../i18n/negotiate.ts';
import { brandLinks, brandMeta } from '../shell/brand-head.ts';
import { openInRouter, useClientLinks } from '../shell/client-links.ts';
import { noteCustomCode, reloadAcrossCustomCode } from '../shell/custom-code-boundary.ts';
import { PageError, PageNotFound } from '../shell/error-page.tsx';
import { muxLabels, useFieldLabels, useProseLabels } from '../shell/labels.ts';
import { PrefsProvider } from '../shell/prefs.tsx';
import { getRootData } from '../shell/root-data.ts';
import { Shell } from '../shell/shell.tsx';
import { titleForMatches } from '../shell/title.ts';
import { useForgetKeptAfterChanges, useScrollKeptThroughLoading } from '../shell/kept-pages.ts';
import { useViewerSync } from '../shell/viewer-sync.ts';
import appCss from '../styles.css?url';

export const Route = createRootRoute({
  // One server call gathers the negotiated locale (from Accept-Language, dehydrated so the
  // client hydrates with the same value), the display cookie, the session and the sidebar's
  // lists. They only change by a full page load, a preference change (kept in state) or a
  // router.invalidate() (also run when a tab that was hidden comes back showing a different
  // viewer than the browser's latest, shell/viewer-sync.ts), so a client-side navigation does
  // not ask again.
  loader: () => getRootData(),
  staleTime: Infinity,
  // While an admin's custom code is set, a move between the pages it applies to and those it is kept from loads the
  // whole document (shell/custom-code-boundary.ts).
  beforeLoad: reloadAcrossCustomCode,
  head: ({ loaderData, matches }) => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      // The page title convention (shell/title.ts); a route's own head title wins.
      { title: titleForMatches(loaderData?.locale ?? DEFAULT_LOCALE, loaderData?.shell.siteName ?? '', matches) },
    ],
    // Mux UI's stylesheet is its own file so the payload budget can measure it alone
    // (e2e/payload); the app's styles come after it and share its layer order, and the site's
    // brand pack, if it has one, after those (its compiled theme, then its own sheet).
    links: [
      { rel: 'stylesheet', href: muxCss, id: 'pb-mux-css' },
      { rel: 'stylesheet', href: appCss },
      ...brandLinks(loaderData?.shell.brand ?? ''),
    ],
  }),
  shellComponent: RootDocument,
  component: RootComponent,
  errorComponent: PageError,
  notFoundComponent: PageNotFound,
});

type RootData = ReturnType<typeof Route.useLoaderData>;

/**
 * The document around every page, the error page included: it renders even when the root loader
 * failed (no data: English, the system scheme), so that page still gets its styles and scripts.
 */
function RootDocument({ children }: { children: ReactNode }) {
  const data: RootData | undefined = Route.useLoaderData();
  const scheme = data?.prefs.scheme ?? 'system';
  return (
    // suppressHydrationWarning: for the 'system' scheme the inline script may already have
    // switched data-muxui-color-scheme to dark before React hydrates <html>.
    <html lang={data?.locale ?? DEFAULT_LOCALE} {...rootThemeAttributes(scheme, data?.shell.brand ?? '')} suppressHydrationWarning>
      <head>
        {scheme === 'system' && <script dangerouslySetInnerHTML={{ __html: systemSchemeScript }} />}
        {/* What is typed into a text area before the page hydrates (kept-value.ts). */}
        <script dangerouslySetInnerHTML={{ __html: typedTextScript }} />
        {/* The brand pack's theme colours: here, as head() keeps only the last meta of a name. */}
        {brandMeta(data?.shell.brand ?? '', scheme).map((meta) => (
          <meta key={meta.media ?? 'all'} {...meta} />
        ))}
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/** Mux UI's `useHref`: the URL the browser shows for an internal href, as the router's own links print it. */
function useRouterHref(href: string): string {
  return useRouter().history.createHref(href);
}

function RootComponent() {
  const { locale, prefs, session, shell } = Route.useLoaderData();
  const router = useRouter();
  const proseLabels = useProseLabels();
  const fieldLabels = useFieldLabels();
  const navigate = useCallback((href: string) => openInRouter(router, href), [router]);
  useClientLinks();
  useForgetKeptAfterChanges();
  useScrollKeptThroughLoading();
  useViewerSync(session?.actorId ?? '');
  noteCustomCode(
    Boolean(shell.customCode),
    (pathname) => router.getMatchedRoutes(pathname)[0].map((route) => route.id),
    router.state.location.pathname,
  );

  // Shell marker only; the page marker comes from route content (shell/hydration.ts).
  useEffect(() => {
    document.documentElement.dataset.shellHydrated = '1';
  }, []);

  return (
    <LocaleProvider locale={locale} labels={muxLabels(locale)} navigate={navigate} useHref={useRouterHref}>
      <PrefsProvider initial={prefs}>
        <ProseLabelsProvider value={proseLabels}>
          <FieldLabelsProvider value={fieldLabels}>
            <ToastProvider>
              {/* A page's own failure renders PageError in place of the page (the router's defaultErrorComponent). */}
              <Shell>
                <Outlet />
              </Shell>
            </ToastProvider>
          </FieldLabelsProvider>
        </ProseLabelsProvider>
      </PrefsProvider>
    </LocaleProvider>
  );
}
