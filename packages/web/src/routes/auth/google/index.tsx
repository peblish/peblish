import { googleEnabled, startGoogle } from '@peblish/core/identity/google';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { clientIp, forbidden, pageSession, readForm, respond, sameOrigin } from '../../../server/auth.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { ownHeader } from '../../../shell/view-header.tsx';
import { authHead, SearchText, withQuery } from '../-route.ts';
import { asFormError, errorKey } from '../-ui/errors.ts';
import { Hidden } from '../-ui/form.tsx';
import { GoogleButton } from '../-ui/google-button.tsx';
import { AuthPage } from '../-ui/page.tsx';

const Search = type({ 'error?': SearchText, 'paused?': SearchText, 'redirect?': SearchText, 'invite?': SearchText });
const Body = type({ 'redirect?': 'string', 'invite?': 'string' });

/** Whether Google is on, and whether someone is signed in (a link trip from settings goes back there). */
const loadGoogleOutcome = createServerFn({ method: 'GET' }).handler(async () => ({
  google: await googleEnabled(),
  signedIn: (await pageSession()) !== null,
}));

// Continue with Google. The POST (the button on sign in and sign up, GoogleDoor) starts a sign-in trip and sends
// the browser to Google; linking starts from settings. The page is where a trip that did not end signed in says
// why (google/return.ts): cancelled, refused, or a Google address with no account while sign-up is paused.
export const Route = createFileRoute('/auth/google/')({
  validateSearch: Search,
  loader: () => loadGoogleOutcome(),
  head: authHead,
  staticData: ownHeader,
  component: GoogleOutcome,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return respond(request, { error: 'form.invalid', back: '/auth/google' });
        const started = await startGoogle({ intent: 'sign-in', ip: clientIp(request), redirect: body.redirect, invite: body.invite });
        if (!started.ok) return respond(request, { error: started.reason, back: '/auth/google', keep: body });
        // Always a 303, never JSON: the form is a plain one, and Google's page is a full navigation.
        return new Response(null, {
          status: 303,
          headers: [['location', started.url], ...started.cookies.map((cookie) => ['set-cookie', cookie] as [string, string])],
        });
      },
    },
  },
});

function GoogleOutcome() {
  const { t } = useTranslate();
  const search = Route.useSearch();
  const { google, signedIn } = Route.useLoaderData();
  useRouteHydrated();
  const error = asFormError(search.error);
  const signIn = withQuery('/auth/sign-in', { redirect: search.redirect });
  // A trip that started from an invite's sign-up goes back there; otherwise to sign in.
  const otherWay = search.invite ? withQuery('/auth/sign-up', { invite: search.invite }) : signIn;
  if (signedIn)
    return (
      <AuthPage title={t('auth', 'google.title')} state="signed-in">
        <div className="auth-form">
          {error && (
            <Notice tone="danger" role="alert">
              {t('auth', errorKey(error))}
            </Notice>
          )}
          <Text as="p" size="sm">
            <Link href="/settings/security">{t('auth', 'google.backToSettings')}</Link>
          </Text>
        </div>
      </AuthPage>
    );
  if (search.paused)
    return (
      <AuthPage title={t('auth', 'signIn.title')} state="paused">
        <div className="auth-form">
          <Notice tone="warning" role="alert">
            {t('auth', 'google.paused')}
          </Notice>
          <Text as="p" size="sm" color="muted">
            {t('auth', 'google.otherAddress')} <Link href={signIn}>{t('auth', 'google.signInWithThat')}</Link>
          </Text>
          <Text as="p" size="sm">
            <Link href="/">{t('auth', 'paused.back')}</Link>
          </Text>
        </div>
      </AuthPage>
    );
  return (
    <AuthPage title={t('auth', 'signIn.title')} state={error === 'google.cancelled' ? 'cancelled' : 'refused'}>
      <div className="auth-form">
        {error && (
          <Notice tone={error === 'google.cancelled' ? 'neutral' : 'danger'} role={error === 'google.cancelled' ? 'status' : 'alert'}>
            {t('auth', errorKey(error))}
          </Notice>
        )}
        {google && (
          <form method="post" action="/auth/google" className="auth-google">
            {search.redirect && <Hidden name="redirect" value={search.redirect} />}
            {search.invite && <Hidden name="invite" value={search.invite} />}
            <GoogleButton label={t('auth', 'signIn.google')} />
          </form>
        )}
        <Text as="p" size="sm">
          <Link href={otherWay}>{t('auth', 'google.otherWay')}</Link>
        </Text>
      </div>
    </AuthPage>
  );
}
