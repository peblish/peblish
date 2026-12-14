import { localHandles } from '@peblish/core/identity/handles';
import { proveByLink } from '@peblish/core/identity/proof';
import { Button } from '@peblish/ui/components/button';
import { Link } from '@peblish/ui/components/link';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { useTranslate } from '../../i18n/use-translate.ts';
import { clientIp, forbidden, PRIVATE_NO_STORE, readForm, respond, sameOrigin } from '../../server/auth.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { ownHeader } from '../../shell/view-header.tsx';
import { afterProof } from './-proven.ts';
import { authHead, SearchText } from './-route.ts';
import { asFormError } from './-ui/errors.ts';
import { AuthForm, Hidden } from './-ui/form.tsx';
import { AuthPage, FormActions } from './-ui/page.tsx';

const Search = type({ 'error?': SearchText, 'token?': SearchText });
const Body = type({ token: 'string' });

const loadHost = createServerFn({ method: 'GET' }).handler(async () => {
  // The token is a bearer secret: the server function's own reply stays out of caches too.
  setResponseHeader('cache-control', PRIVATE_NO_STORE);
  setResponseHeader('x-robots-tag', 'noindex');
  return { host: (await localHandles()).host };
});

// The emailed link (core emailLinkPath): it opens in whatever browser the mail app uses, and mail scanners open
// links too, so the page only names the site and offers Continue; the POST spends the link (proveByLink) and signs
// in, or goes on to Finish your account for a new address.
export const Route = createFileRoute('/auth/email')({
  validateSearch: Search,
  loader: () => loadHost(),
  head: authHead,
  staticData: ownHeader,
  component: EmailLink,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return respond(request, { error: 'link.expired', back: '/auth/email' });
        const proven = await proveByLink({ token: body.token, ip: clientIp(request) });
        if (proven.kind === 'refused') {
          // Only a spent budget or a busy admins lock keeps the link for another try; any other refusal means the link is done.
          const keep = proven.reason === 'rate.limited' || proven.reason === 'admin.busy' ? { token: body.token } : undefined;
          return respond(request, { error: proven.reason, back: '/auth/email', keep, cookies: proven.cookies });
        }
        return afterProof(request, proven, '/auth/email');
      },
    },
  },
});

function EmailLink() {
  const { t } = useTranslate();
  const search = Route.useSearch();
  const { host } = Route.useLoaderData();
  useRouteHydrated();
  const again = (
    <Text as="p" size="sm">
      <Link href="/auth/sign-in">{t('auth', 'email.again')}</Link>
    </Text>
  );
  return (
    <AuthPage title={t('auth', 'email.title', { host })} state={search.token ? undefined : 'expired'}>
      <AuthForm
        action="/auth/email"
        label={t('auth', 'email.title', { host })}
        error={asFormError(search.error ?? (search.token ? undefined : 'link.expired'))}
        className="auth-form"
      >
        {search.token ? (
          <>
            <Text as="p">{t('auth', 'email.body', { host })}</Text>
            <Hidden name="token" value={search.token} />
            <FormActions aside={again}>
              <Button type="submit" variant="primary">
                {t('auth', 'email.submit')}
              </Button>
            </FormActions>
          </>
        ) : (
          again
        )}
      </AuthForm>
    </AuthPage>
  );
}
