import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { communityPath, newCommunityPath } from '../../../shell/paths.ts';
import { errorKey } from '../-errors.ts';
import type { FormData } from '../-form-load.ts';
import { CommunityForm } from './community-form.tsx';
import { PageHeader } from '../../../shell/view-header.tsx';

/** The form, or why this viewer does not get it (their reason, in place: the page answered 403). */
export function FormPage({ data, error, back }: { data: FormData; error: string | undefined; back?: string }) {
  const { t } = useTranslate();
  useRouteHydrated();
  if (data.status === 'ok')
    return (
      // Keyed by the community, so the router reusing this component for another one starts its form afresh.
      <CommunityForm key={data.handle ?? 'new'} handle={data.handle} initial={data.initial} adminOnly={data.adminOnly} error={error} />
    );
  const reason = data.status === 'refused' ? data.reason : 'target.not_found';
  // Two-factor is the reason the viewer can fix in a minute, so it links to where they turn it
  // on, or to signing in again with it when this session skipped it.
  const action =
    reason === 'auth.two_factor_required' ? (
      <Link href="/settings/security">{t('communities', 'form.security')}</Link>
    ) : reason === 'auth.two_factor_sign_in_required' ? (
      <Link href={`/auth/sign-in?redirect=${encodeURIComponent(newCommunityPath)}`}>{t('communities', 'form.signIn')}</Link>
    ) : back !== undefined ? (
      <Link href={communityPath({ handle: back })}>{t('communities', 'form.back')}</Link>
    ) : undefined;
  return (
    <main className="cm-form cm-refused" data-state="refused">
      <PageHeader title={t('communities', 'form.refused')} />
      <Notice tone="danger" role="alert" action={action}>
        {t('communities', errorKey(reason))}
      </Notice>
    </main>
  );
}
