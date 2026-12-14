import { LinkTabs } from '@peblish/ui/components/link-tabs';
import { FormSkeleton } from '@peblish/ui/skeleton/skeletons';
import { Text } from '@peblish/ui/components/text';
import { getRouteApi, useLocation, useMatch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { PageHeader } from '../../../shell/view-header.tsx';

/**
 * A settings page in the Commons frame's centre column: the page's name in the frame's bar (its route sets
 * `staticData: ownHeader`), then Account, Security, Blocks, API tokens while the site's API is on (the /settings
 * route's loader), and Invites for admins, as tabs that are real links (so they work before hydration), then its sections.
 * `busy` while its loading host stands in for it (settingsPending).
 */
export function SettingsLayout({ admin, title, busy, children }: { admin: boolean; title: string; busy?: boolean; children: ReactNode }) {
  const { t } = useTranslate();
  const { pathname } = useLocation();
  const tokensTab = useMatch({ from: '/settings', shouldThrow: false })?.loaderData?.tokensTab === true;
  const here = pathname.replace(/\/+$/, '');
  const item = (to: string, label: string) => ({ to, label, active: here === to });
  return (
    <main className="pb-page settings settings__page" aria-busy={busy || undefined}>
      <PageHeader title={title} />
      <LinkTabs
        aria-label={t('settings', 'nav.label')}
        className="settings__nav"
        items={[
          item('/settings/account', t('settings', 'nav.account')),
          item('/settings/security', t('settings', 'nav.security')),
          item('/settings/blocks', t('settings', 'nav.blocks')),
          // Its New token page is under it too.
          ...(tokensTab ? [{ ...item('/settings/api-tokens', t('tokens', 'nav')), active: here.startsWith('/settings/api-tokens') }] : []),
          ...(admin ? [item('/admin/registration', t('settings', 'nav.invites'))] : []),
        ]}
      />
      <div className="settings__main">{children}</div>
    </main>
  );
}

/** One settings section, flat on the page and named by its heading; a rule sets it off from the one before. */
export function SettingsSection({
  id,
  title,
  className,
  children,
}: {
  id: string;
  title: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className={['settings__section', className].filter(Boolean).join(' ')}>
      <Text as="h2" variant="title" size="sm" id={`${id}-title`}>
        {title}
      </Text>
      <div className="settings__body">{children}</div>
    </section>
  );
}

const root = getRouteApi('__root__');
type Translate = ReturnType<typeof useTranslate>['t'];

/**
 * A settings tab's loading host (the route's pendingComponent): the page's name and the settings tabs stay in
 * place, and a form's fields stand in for its sections until the data comes.
 */
export function settingsPending(title: (t: Translate) => string) {
  return function SettingsPending() {
    const { t } = useTranslate();
    const { session } = root.useLoaderData();
    return (
      <SettingsLayout admin={session?.siteRole === 'admin'} title={title(t)} busy>
        <FormSkeleton label={t('shell', 'loading.page')} />
      </SettingsLayout>
    );
  };
}
