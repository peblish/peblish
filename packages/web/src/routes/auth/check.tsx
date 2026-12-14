import { proveByCode, readEmailChallenge, requestEmailProof } from '@peblish/core/identity/proof';
import { Button } from '@peblish/ui/components/button';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { useId } from 'react';
import { useTranslate } from '../../i18n/use-translate.ts';
import { clientIp, forbidden, PRIVATE_NO_STORE, readForm, respond, sameOrigin } from '../../server/auth.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { takesOnce } from '../../shell/kept-pages.ts';
import { ownHeader } from '../../shell/view-header.tsx';
import { afterProof } from './-proven.ts';
import { authHead, SearchText, withQuery } from './-route.ts';
import { asFormError, type FormError } from './-ui/errors.ts';
import { AuthForm, CodeField, Hidden, rich } from './-ui/form.tsx';
import { AuthPage, FormActions } from './-ui/page.tsx';

const Search = type({ 'error?': SearchText, 'redirect?': SearchText, 'invite?': SearchText, 'sent?': SearchText });
const Body = type({ intent: "'code'", code: 'string', 'redirect?': 'string', 'invite?': 'string' }).or({
  intent: "'resend'",
  input: 'string',
  purpose: "'sign-in' | 'sign-up'",
  'redirect?': 'string',
  'invite?': 'string',
});

/** This browser's emailed challenge: only what was typed, and whether it signs in or up; null when none is live. */
const loadChallenge = createServerFn({ method: 'GET' }).handler(async () => {
  setResponseHeader('cache-control', PRIVATE_NO_STORE);
  return { challenge: await readEmailChallenge(getRequest().headers) };
});

// Check your email (B): the code from the mail this browser asked for (sign-in.tsx, sign-up.tsx), or its link,
// which opens email.tsx in whatever browser the mail app uses. The same page for sign in and sign up; only sign
// in offers the password. "Send a new code" asks again for what was typed, which the page carries.
export const Route = createFileRoute('/auth/check')({
  // Never kept: the challenge is used up by the code, and the page must not show it after.
  ...takesOnce,
  validateSearch: Search,
  loader: { handler: () => loadChallenge(), staleReloadMode: 'blocking' },
  head: authHead,
  staticData: ownHeader,
  component: Check,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return respond(request, { error: 'form.invalid', back: '/auth/check' });
        const keep = { redirect: body.redirect, invite: body.invite };
        if (body.intent === 'resend') {
          const sent = await requestEmailProof({ ...body, ip: clientIp(request) });
          if (!sent.ok) return respond(request, { error: sent.reason, back: '/auth/check', keep });
          return respond(request, { redirect: withQuery('/auth/check', { ...keep, sent: 'yes' }), cookies: sent.cookies });
        }
        const proven = await proveByCode({ headers: request.headers, code: body.code, ip: clientIp(request) });
        if (proven.kind === 'refused')
          return respond(request, { error: proven.reason, back: '/auth/check', keep, cookies: proven.cookies });
        return afterProof(request, proven, withQuery('/auth/check', keep));
      },
    },
  },
});

/**
 * Why there is no challenge to show, from the refusal that led here: a rate limit, or a right code whose account
 * could not be signed in (-proven.ts: it was deleted meanwhile); anything else (a fifth wrong code too) ended it.
 */
function endedBy(error: FormError | undefined): 'rate.limited' | 'target.not_found' | 'target.deleted' | 'code.expired' {
  return error === 'rate.limited' || error === 'target.not_found' || error === 'target.deleted' ? error : 'code.expired';
}

function Check() {
  const { t } = useTranslate();
  const search = Route.useSearch();
  const { challenge } = Route.useLoaderData();
  const resend = useId();
  useRouteHydrated();
  // Back to sign-up with the invite when one is known, else to sign in.
  const start = search.invite
    ? withQuery('/auth/sign-up', { invite: search.invite })
    : withQuery('/auth/sign-in', { redirect: search.redirect });
  // Expired, used up by five wrong codes, or never asked for in this browser: the way back to the start.
  if (!challenge)
    return (
      <AuthPage title={t('auth', 'check.title')} state="expired">
        <div className="auth-form">
          <Notice tone="warning" role="alert">
            {t('auth', `error.${endedBy(asFormError(search.error))}`)}
          </Notice>
          <Text as="p" size="sm">
            <Link href={start}>{t('auth', 'check.startAgain')}</Link>
          </Text>
        </div>
      </AuthPage>
    );
  return (
    <AuthPage title={t('auth', 'check.title')}>
      <AuthForm action="/auth/check" label={t('auth', 'check.title')} error={asFormError(search.error)} className="auth-form">
        <Text as="p">
          {rich(t('auth', 'check.sent'), {
            input: (
              <Text variant="label" size="md">
                {challenge.input}
              </Text>
            ),
          })}
        </Text>
        {search.sent && (
          <Notice tone="success" role="status">
            {t('auth', 'check.resent')}
          </Notice>
        )}
        <Hidden name="intent" value="code" />
        {search.redirect && <Hidden name="redirect" value={search.redirect} />}
        {search.invite && <Hidden name="invite" value={search.invite} />}
        <CodeField label={t('auth', 'check.code')} required />
        <FormActions
          aside={
            <>
              {/* Posts the form below, not this one: no nested form, and the code field's `required` does not stop it. */}
              <Button type="submit" form={resend} variant="ghost" size="sm">
                {t('auth', 'check.resend')}
              </Button>
              {challenge.purpose === 'sign-in' && (
                <Text as="p" size="sm">
                  <Link href={withQuery('/auth/password', { redirect: search.redirect, via: 'check' })}>
                    {t('auth', 'check.usePassword')}
                  </Link>
                </Text>
              )}
            </>
          }
        >
          <Button type="submit" variant="primary">
            {t('auth', 'check.submit')}
          </Button>
        </FormActions>
      </AuthForm>
      <form id={resend} method="post" action="/auth/check" hidden>
        <Hidden name="intent" value="resend" />
        <Hidden name="input" value={challenge.input} />
        <Hidden name="purpose" value={challenge.purpose} />
        {search.redirect && <Hidden name="redirect" value={search.redirect} />}
        {search.invite && <Hidden name="invite" value={search.invite} />}
      </form>
    </AuthPage>
  );
}
