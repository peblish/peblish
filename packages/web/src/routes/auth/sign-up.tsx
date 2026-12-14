import { googleEnabled } from '@peblish/core/identity/google';
import { localHandles } from '@peblish/core/identity/handles';
import { requestEmailProof } from '@peblish/core/identity/proof';
import { readSetting } from '@peblish/core/settings/read';
import { Button } from '@peblish/ui/components/button';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { useTranslate } from '../../i18n/use-translate.ts';
import { ageGated, clientIp, forbidden, PRIVATE_NO_STORE, readForm, respond, sameOrigin } from '../../server/auth.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { takesOnce } from '../../shell/kept-pages.ts';
import { ownHeader } from '../../shell/view-header.tsx';
import { authHead, SearchText, withQuery } from './-route.ts';
import { asFormError } from './-ui/errors.ts';
import { AuthForm, Field, Hidden } from './-ui/form.tsx';
import { GoogleDoor } from './-ui/google-button.tsx';
import { AuthPage, FormActions } from './-ui/page.tsx';
import { UnderSixteen } from './-ui/under-16.tsx';

const Search = type({ 'error?': SearchText, 'invite?': SearchText });
const Body = type({ email: 'string', 'invite?': 'string' });

const loadSignUp = createServerFn({ method: 'GET' }).handler(async () => {
  // Per browser (the age gate): the server function's own reply, on a client-side navigation, too.
  setResponseHeader('cache-control', PRIVATE_NO_STORE);
  const { host } = await localHandles();
  // An under-16 answer blocks this browser for 24 hours (server/auth.ts).
  if (ageGated(getRequest())) return { host, blocked: true, paused: false, google: false };
  // Registration switched off (admin Settings): said up front, before anyone types an address. Finish your
  // account still refuses on its own (register, site.disabled), for a sign-up already under way.
  if (!(await readSetting('registration.enabled'))) return { host, blocked: false, paused: true, google: false };
  return { host, blocked: false, paused: false, google: await googleEnabled() };
});

// Sign up, B (email first): Continue with Google, or an address and Continue, which goes on to Check your email.
// Either only proves the address; Finish your account (finish.tsx) asks for the handle, the date of birth, the
// terms and the invite. An invite the page came with (?invite=, from the invite page) rides along to Finish.
export const Route = createFileRoute('/auth/sign-up')({
  // Never fetched ahead or kept: what it shows depends on this browser's age gate, which Finish your account can set.
  ...takesOnce,
  validateSearch: Search,
  loader: () => loadSignUp(),
  head: authHead,
  staticData: ownHeader,
  component: SignUp,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        if (ageGated(request)) return respond(request, { redirect: '/auth/sign-up' });
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return respond(request, { error: 'form.invalid', back: '/auth/sign-up' });
        const invite = body.invite?.trim() || undefined;
        const sent = await requestEmailProof({ input: body.email, ip: clientIp(request), purpose: 'sign-up', invite });
        if (!sent.ok) return respond(request, { error: sent.reason, back: '/auth/sign-up', keep: { invite } });
        return respond(request, { redirect: withQuery('/auth/check', { invite }), cookies: sent.cookies });
      },
    },
  },
});

function SignUp() {
  const { t } = useTranslate();
  const data = Route.useLoaderData();
  useRouteHydrated();
  return (
    <AuthPage title={t('auth', data.blocked ? 'under16.title' : 'signUp.title')} state={data.paused ? 'paused' : undefined}>
      {data.blocked ? <UnderSixteen host={data.host} /> : data.paused ? <Paused /> : <SignUpDoor google={data.google} />}
    </AuthPage>
  );
}

/** Registration is off: the page says so in place of the form, with the ways on (sign in, the feeds). */
function Paused() {
  const { t } = useTranslate();
  return (
    <div className="auth-form">
      <Notice tone="warning" role="status">
        {t('auth', 'paused.body')}
      </Notice>
      <Text as="p" size="sm" color="muted">
        {t('auth', 'signUp.haveAccount')} <Link href="/auth/sign-in">{t('auth', 'signUp.signIn')}</Link>
      </Text>
      <Text as="p" size="sm">
        <Link href="/">{t('auth', 'paused.back')}</Link>
      </Text>
    </div>
  );
}

function SignUpDoor({ google }: { google: boolean }) {
  const { t } = useTranslate();
  const search = Route.useSearch();
  return (
    <div className="auth-form">
      {google && <GoogleDoor label={t('auth', 'signIn.google')} or={t('auth', 'signIn.or')} invite={search.invite} />}
      <AuthForm action="/auth/sign-up" label={t('auth', 'signUp.title')} error={asFormError(search.error)} className="auth-form">
        {search.invite && <Hidden name="invite" value={search.invite} />}
        <Field
          label={t('auth', 'signUp.email')}
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          hint={t('auth', 'signUp.emailHint')}
        />
        <FormActions
          aside={
            <Text as="p" size="sm" color="muted">
              {t('auth', 'signUp.haveAccount')} <Link href="/auth/sign-in">{t('auth', 'signUp.signIn')}</Link>
            </Text>
          }
        >
          <Button type="submit" variant="primary">
            {t('auth', 'signUp.continue')}
          </Button>
        </FormActions>
      </AuthForm>
    </div>
  );
}
