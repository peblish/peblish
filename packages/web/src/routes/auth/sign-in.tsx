import { requestEmailProof } from '@peblish/core/identity/proof';
import { Button } from '@peblish/ui/components/button';
import { Link } from '@peblish/ui/components/link';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute } from '@tanstack/react-router';
import { type } from 'arktype';
import { useTranslate } from '../../i18n/use-translate.ts';
import { clientIp, forbidden, readForm, respond, sameOrigin } from '../../server/auth.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { ownHeader } from '../../shell/view-header.tsx';
import { loadGoogle } from './-google.ts';
import { authHead, SearchText, withQuery } from './-route.ts';
import { asFormError } from './-ui/errors.ts';
import { AuthForm, Field, Hidden } from './-ui/form.tsx';
import { GoogleDoor } from './-ui/google-button.tsx';
import { AuthPage, FormActions } from './-ui/page.tsx';

const Search = type({ 'error?': SearchText, 'redirect?': SearchText });
const Body = type({ identifier: 'string', 'redirect?': 'string' });

// Sign in, B (email first): Continue with Google, or one field (an address or a handle) and Continue. Continue
// always goes on to Check your email (check.tsx), whether or not an account matches, so the page tells no one
// which addresses or handles have one. The password (password.tsx) is a link here, so it never waits on the email
// budgets, and on Check your email.
export const Route = createFileRoute('/auth/sign-in')({
  validateSearch: Search,
  loader: () => loadGoogle(),
  head: authHead,
  staticData: ownHeader,
  component: SignIn,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return respond(request, { error: 'form.invalid', back: '/auth/sign-in' });
        const sent = await requestEmailProof({
          input: body.identifier,
          ip: clientIp(request),
          purpose: 'sign-in',
          redirect: body.redirect,
        });
        if (!sent.ok) return respond(request, { error: sent.reason, back: '/auth/sign-in', keep: { redirect: body.redirect } });
        return respond(request, { redirect: withQuery('/auth/check', { redirect: body.redirect }), cookies: sent.cookies });
      },
    },
  },
});

function SignIn() {
  const { t } = useTranslate();
  const search = Route.useSearch();
  const { google } = Route.useLoaderData();
  useRouteHydrated();
  return (
    <AuthPage title={t('auth', 'signIn.title')}>
      <div className="auth-form">
        {google && <GoogleDoor label={t('auth', 'signIn.google')} or={t('auth', 'signIn.or')} redirect={search.redirect} />}
        <AuthForm action="/auth/sign-in" label={t('auth', 'signIn.title')} error={asFormError(search.error)} className="auth-form">
          {search.redirect && <Hidden name="redirect" value={search.redirect} />}
          <Field
            label={t('auth', 'signIn.identifier')}
            name="identifier"
            type="text"
            required
            autoComplete="username"
            placeholder={t('auth', 'signIn.identifierPlaceholder')}
          />
          <FormActions
            aside={
              <>
                <Text as="p" size="sm">
                  <Link href={withQuery('/auth/password', { redirect: search.redirect })}>{t('auth', 'signIn.usePassword')}</Link>
                </Text>
                <Text as="p" size="sm" color="muted">
                  {t('auth', 'signIn.noAccount')} <Link href="/auth/sign-up">{t('auth', 'signIn.signUp')}</Link>
                </Text>
              </>
            }
          >
            <Button type="submit" variant="primary">
              {t('auth', 'signIn.continue')}
            </Button>
          </FormActions>
        </AuthForm>
      </div>
    </AuthPage>
  );
}
