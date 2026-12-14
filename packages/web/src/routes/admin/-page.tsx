import { SectionTabs } from '@peblish/ui/components/section-tabs';
import { getRouteApi, useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslate } from '../../i18n/use-translate.ts';
import { adminPaths } from '../../shell/paths.ts';
import { PageHeader } from '../../shell/view-header.tsx';

export { ownHeader, PageHeader } from '../../shell/view-header.tsx';

// The staff pages in the Commons frame: the page's name is the h1 in the frame's view header
// (PageHeader, shell/view-header.tsx), with the admin tabs under it.

const root = getRouteApi('__root__');

const tabs = [
  { key: 'settings', href: adminPaths.settings },
  { key: 'pages', href: adminPaths.pages },
  { key: 'reports', href: adminPaths.reports },
  { key: 'bans', href: adminPaths.bans },
  { key: 'peers', href: adminPaths.peers },
  { key: 'media', href: adminPaths.media },
  { key: 'registration', href: adminPaths.registration },
  { key: 'sign-in', href: adminPaths.signIn },
  { key: 'custom-code', href: adminPaths.customCode },
  { key: 'admins', href: adminPaths.admins },
] as const;

/**
 * The admin-tabs tab bar: SectionTabs, real links with Mux Tabs' look, since each tab is its own route
 * (Mux Tabs are buttons). Admins see every tab; a moderator who is not an admin sees only Reports, the
 * one admin page open to moderators. Each page still checks who may see it (signed out, not an admin,
 * two-factor off); this only chooses the tabs.
 */
function AdminTabs() {
  const { t } = useTranslate();
  const { session, shell } = root.useLoaderData();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const shown = session?.siteRole === 'admin' ? tabs : shell.reportCount !== null ? tabs.filter(({ key }) => key === 'reports') : [];
  if (shown.length === 0) return null;
  return (
    <SectionTabs
      aria-label={t('shell', 'admin.tabs')}
      items={shown.map(({ key, href }) => ({
        to: href,
        label: t('shell', `admin.tab.${key}`),
        active: pathname === href || pathname.startsWith(`${href}/`),
      }))}
    />
  );
}

/**
 * An admin page in the frame: its <main> holds the view header with the page's name, the admin tabs
 * under it, then the page (`pb-page`, with the page's own class for its styles). `root` on the queue;
 * `busy` while its loading host stands in for it (-pending.tsx).
 */
export function AdminPage({
  title,
  className,
  root: top,
  busy,
  children,
}: {
  title: string;
  className: string;
  root?: boolean;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <main className="adm-main" aria-busy={busy || undefined}>
      <PageHeader title={title} root={top} />
      <AdminTabs />
      <div className={`pb-page ${className}`}>{children}</div>
    </main>
  );
}
