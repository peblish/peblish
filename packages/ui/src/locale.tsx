import { MuxProvider, type MuxLabels } from '@muxui/react';
import type { ReactNode } from 'react';

// Mux's English defaults are exported for the web app's test that its catalogue mirrors them.
export { MUXUI_DEFAULT_LABELS, type MuxLabels } from '@muxui/react';

/**
 * Gives every Mux component the request's locale (server-detected, so SSR and hydration agree),
 * the strings Mux writes itself in that language (`labels`; a key left out stays Mux's English, and
 * a component's own label prop still wins) and, optionally, the app's router: `navigate` opens a
 * Mux Link's href without a page load and `useHref` (run as a hook) turns an href into the URL the
 * browser shows. ui imports no router; the web app passes its own. Pass one `labels` object per
 * locale, kept between renders, so Mux does not merge it again on every render.
 */
export function LocaleProvider({
  locale,
  labels,
  navigate,
  useHref,
  children,
}: {
  locale: string;
  labels?: Partial<MuxLabels>;
  navigate?: (href: string) => void;
  useHref?: (href: string) => string;
  children: ReactNode;
}) {
  return (
    <MuxProvider locale={locale} labels={labels} navigate={navigate} useHref={useHref}>
      {children}
    </MuxProvider>
  );
}
