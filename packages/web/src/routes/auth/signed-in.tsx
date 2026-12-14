import { takeFlash } from '@peblish/core/identity/flash';
import { localHandles } from '@peblish/core/identity/handles';
import { ButtonLink } from '@peblish/ui/components/button-link';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { useTranslate } from '../../i18n/use-translate.ts';
import { pageSession, safeRedirect } from '../../server/auth.ts';
import { input } from '../../server/input.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { takesOnce } from '../../shell/kept-pages.ts';
import { ownHeader } from '../../shell/view-header.tsx';
import { authHead, SearchText, WIPED_FLASH } from './-route.ts';
import { AuthPage, FormActions } from './-ui/page.tsx';

const Search = type({ 'redirect?': SearchText });

/** Where to go next, and whether this session has the wiped notice to show (once: the flash is taken). */
const loadNotice = createServerFn({ method: 'GET' })
  .validator(input(type({ 'redirect?': 'string' })))
  .handler(async ({ data }) => {
    const next = safeRedirect(data.redirect, (await localHandles()).origin);
    const session = await pageSession();
    const wiped = session !== null && (await takeFlash(session.sessionId, WIPED_FLASH)) !== null;
    return { next, wiped };
  });

// Signed in through a proof that claimed an account whose address was never confirmed (core/identity/pre-claim.ts):
// its old password, sessions, API tokens and two-factor are gone, and the member is told so once, here (-proven.ts),
// on the way to where they were going. Without the notice to show, the page sends them straight on.
export const Route = createFileRoute('/auth/signed-in')({
  // Never kept: the notice is shown once.
  ...takesOnce,
  validateSearch: Search,
  loaderDeps: ({ search }) => ({ redirect: search.redirect }),
  loader: {
    handler: async ({ deps }) => {
      const notice = await loadNotice({ data: deps.redirect ? { redirect: deps.redirect } : {} });
      if (!notice.wiped) throw redirect({ href: notice.next });
      return notice;
    },
    staleReloadMode: 'blocking',
  },
  head: authHead,
  staticData: ownHeader,
  component: SignedIn,
});

function SignedIn() {
  const { t } = useTranslate();
  const { next } = Route.useLoaderData();
  useRouteHydrated();
  return (
    <AuthPage title={t('auth', 'signedIn.title')}>
      <div className="auth-form">
        <Notice tone="warning" role="status">
          {t('auth', 'signedIn.wiped')}
        </Notice>
        <FormActions
          aside={
            <Text as="p" size="sm">
              <Link href="/settings/security">{t('auth', 'signedIn.addPassword')}</Link>
            </Text>
          }
        >
          <ButtonLink href={next}>{t('auth', 'signedIn.continue')}</ButtonLink>
        </FormActions>
      </div>
    </AuthPage>
  );
}
