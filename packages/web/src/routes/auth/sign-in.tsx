import { localHandles } from '@peblish/core/identity/handles';
import { signInWithPassword } from '@peblish/core/identity/sign-in';
import { Button } from '@peblish/ui/components/button';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute } from '@tanstack/react-router';
import { type } from 'arktype';
import { useTranslate } from '../../i18n/use-translate.ts';
import { clientIp, forbidden, forwardedHeaders, readForm, respond, safeRedirect, sameOrigin } from '../../server/auth.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { asFormError } from './-ui/errors.ts';
import { AuthForm, Field, Hidden } from './-ui/form.tsx';
import { authHead, SearchText } from './-route.ts';
import { AuthPage, FormActions } from './-ui/page.tsx';

const Search = type({ 'error?': SearchText, 'redirect?': SearchText, 'reset?': SearchText });
const Body = type({ identifier: 'string', password: 'string', 'redirect?': 'string' });

export const Route = createFileRoute('/auth/sign-in')({
  validateSearch: Search,
  head: authHead,
  component: SignIn,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return respond(request, { error: 'form.invalid', back: '/auth/sign-in' });
        const signedIn = await signInWithPassword({
          identifier: body.identifier,
          password: body.password,
          ip: clientIp(request),
          headers: forwardedHeaders(request),
        });
        if (!signedIn.ok) return respond(request, { error: signedIn.reason, back: '/auth/sign-in', keep: { redirect: body.redirect } });
        const { cookies } = signedIn;
        const next = safeRedirect(body.redirect, (await localHandles()).origin);
        // Two-factor accounts get a short-lived two-factor cookie instead of a session.
        if (signedIn.twoFactor) return respond(request, { redirect: `/auth/two-factor?redirect=${encodeURIComponent(next)}`, cookies });
        return respond(request, { redirect: next, cookies });
      },
    },
  },
});

function SignIn() {
  const { t } = useTranslate();
  const search = Route.useSearch();
  useRouteHydrated();
  return (
    <AuthPage title={t('auth', 'signIn.title')}>
      <AuthForm action="/auth/sign-in" label={t('auth', 'signIn.title')} error={asFormError(search.error)} className="auth-form">
        {search.reset && <Notice tone="success">{t('auth', 'signIn.resetDone')}</Notice>}
        {search.redirect && <Hidden name="redirect" value={search.redirect} />}
        <Field
          label={t('auth', 'signIn.identifier')}
          name="identifier"
          type="text"
          required
          autoComplete="username"
          placeholder={t('auth', 'signIn.identifierPlaceholder')}
        />
        <Field
          label={t('auth', 'signIn.password')}
          name="password"
          type="password"
          required
          autoComplete="current-password"
          aside={
            <Text size="sm">
              <Link href="/auth/reset">{t('auth', 'signIn.forgot')}</Link>
            </Text>
          }
        />
        <FormActions
          aside={
            <Text as="p" size="sm" color="muted">
              {t('auth', 'signIn.noAccount')} <Link href="/auth/sign-up">{t('auth', 'signIn.signUp')}</Link>
            </Text>
          }
        >
          <Button type="submit" variant="primary">
            {t('auth', 'signIn.submit')}
          </Button>
        </FormActions>
      </AuthForm>
    </AuthPage>
  );
}
