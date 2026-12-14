import { localHandles } from '@peblish/core/identity/handles';
import { readPendingSignUp } from '@peblish/core/identity/pending';
import { attempt } from '@peblish/core/identity/throttle';
import { registerPasswordless } from '@peblish/core/registration/register';
import { ageOn, dateOfBirth } from '@peblish/schema/identity';
import type { InviteLookup } from '@peblish/schema/invite';
import { Button } from '@peblish/ui/components/button';
import { Checkbox } from '@peblish/ui/components/checkbox';
import { Group } from '@peblish/ui/components/group';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Select } from '@peblish/ui/components/select';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { useId, useState } from 'react';
import { useTranslate } from '../../i18n/use-translate.ts';
import {
  ageGateCookie,
  ageGated,
  clientIp,
  forbidden,
  forwardedHeaders,
  lookupInviteFor,
  PRIVATE_NO_STORE,
  readForm,
  respond,
  safeRedirect,
  sameOrigin,
} from '../../server/auth.ts';
import { input } from '../../server/input.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { takesOnce } from '../../shell/kept-pages.ts';
import { ownHeader } from '../../shell/view-header.tsx';
import { authHead, SearchText, withQuery } from './-route.ts';
import { asFormError } from './-ui/errors.ts';
import { AuthForm, Field, Hidden, rich } from './-ui/form.tsx';
import { AuthPage, FormActions } from './-ui/page.tsx';
import { UnderSixteen } from './-ui/under-16.tsx';

/**
 * What Finish shows of the pending sign-up (readPendingSignUp's answer), spelled out: a type that names the core
 * function keeps core in the page's client bundle. The loader's data is checked against it where it is passed.
 */
type PendingView = { email: string; via: 'email' | 'google'; googleName: string | null; invite: string | null };

const Search = type({ 'error?': SearchText, 'invite?': SearchText, 'username?': SearchText, 'redirect?': SearchText });
const Body = type({
  invite: 'string',
  username: 'string',
  day: 'string',
  month: 'string',
  year: 'string',
  'terms?': 'string',
  'redirect?': 'string',
});

const loadFinish = createServerFn({ method: 'GET' })
  .validator(input(type({ 'invite?': 'string' })))
  .handler(async ({ data }) => {
    // Per browser (its pending sign-up, the age gate): the server function's own reply too.
    setResponseHeader('cache-control', PRIVATE_NO_STORE);
    const request = getRequest();
    const { host } = await localHandles();
    // An under-16 answer blocks this browser for 24 hours (server/auth.ts), here as on the sign-up page.
    if (ageGated(request)) return { host, state: 'blocked' as const };
    const pending = await readPendingSignUp(request.headers);
    if (!pending) return { host, state: 'expired' as const };
    // The code typed last (after a refusal) or the one the sign-up carried. Over the budget of unknown codes,
    // the hint is left out; the POST says why.
    const invite = data.invite ?? pending.invite;
    const lookup = invite ? await lookupInviteFor(request, invite) : null;
    return { host, state: 'ready' as const, pending, invite, lookup };
  });

// Finish your account: the address is proven (an emailed code or link, or Google; core/identity/pending.ts), and
// the handle, the date of birth, the terms and the invite remain. No password: one can be added in settings.
// Creating the account signs it in (registerPasswordless).
export const Route = createFileRoute('/auth/finish')({
  // Never fetched ahead or kept: its loader spends this client's invite lookup budget (shell/kept-pages.ts).
  ...takesOnce,
  validateSearch: Search,
  loaderDeps: ({ search }) => ({ invite: search.invite }),
  loader: ({ deps }) => loadFinish({ data: deps.invite ? { invite: deps.invite } : {} }),
  head: authHead,
  staticData: ownHeader,
  component: Finish,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        if (ageGated(request)) return respond(request, { redirect: '/auth/finish' });
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return respond(request, { error: 'form.invalid', back: '/auth/finish' });
        const back = { back: '/auth/finish', keep: { invite: body.invite, username: body.username, redirect: body.redirect } };
        if (body.terms !== 'on') return respond(request, { error: 'terms.required', ...back });
        // Guessing invite codes: a code that matches no invite counts against the address.
        const counted = await attempt('invite-code', { ip: clientIp(request) });
        if (!counted.allowed) return respond(request, { error: 'rate.limited', ...back });
        const dob = dateOfBirth(body.day, body.month, body.year);
        const result = await registerPasswordless({
          headers: forwardedHeaders(request),
          name: body.username.trim(),
          age: dob ? ageOn(dob) : null,
          inviteCode: body.invite.trim(),
        });
        if (result.ok || result.reason !== 'invite.unknown') await counted.refund();
        if (result.ok)
          return respond(request, { redirect: safeRedirect(body.redirect, (await localHandles()).origin), cookies: result.cookies });
        if (result.reason === 'age.under_16') return respond(request, { redirect: '/auth/finish', cookies: [await ageGateCookie()] });
        // The proven address is gone (30 minutes, or used): back to the start, with the invite.
        if (result.reason === 'signup.expired')
          return respond(request, { error: 'signup.expired', back: '/auth/sign-up', keep: { invite: body.invite.trim() } });
        return respond(request, { error: asFormError(result.reason) ?? 'generic', ...back });
      },
    },
  },
});

function Finish() {
  const { t } = useTranslate();
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  useRouteHydrated();
  if (data.state === 'blocked')
    return (
      <AuthPage title={t('auth', 'under16.title')} state="blocked">
        <UnderSixteen host={data.host} />
      </AuthPage>
    );
  if (data.state === 'expired')
    return (
      <AuthPage title={t('auth', 'finish.title')} state="expired">
        <div className="auth-form">
          <Notice tone="warning" role="alert">
            {t('auth', 'error.signup.expired')}
          </Notice>
          <Text as="p" size="sm">
            <Link href={withQuery('/auth/sign-up', { invite: search.invite })}>{t('auth', 'finish.startAgain')}</Link>
          </Text>
        </div>
      </AuthPage>
    );
  return (
    <AuthPage title={t('auth', 'finish.title')}>
      <FinishForm host={data.host} pending={data.pending} invite={data.invite} lookup={data.lookup} />
    </AuthPage>
  );
}

type Ready = { host: string; pending: PendingView; invite: string | null; lookup: InviteLookup | null };

function FinishForm({ host, pending, invite, lookup }: Ready) {
  const { locale, t } = useTranslate();
  const search = Route.useSearch();
  // The handle the account will have, shown as it is typed (without JavaScript, the placeholder's).
  const [name, setName] = useState(search.username ?? '');
  const dob = useId();
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  const months = Array.from({ length: 12 }, (_, month) => ({ id: String(month + 1), label: monthName.format(Date.UTC(2000, month, 1)) }));
  const email = (
    <Text variant="label" size="md">
      {pending.email}
    </Text>
  );
  return (
    <AuthForm action="/auth/finish" label={t('auth', 'finish.title')} error={asFormError(search.error)} className="auth-form">
      <Text as="p">{rich(t('auth', pending.via === 'google' ? 'finish.viaGoogle' : 'finish.viaEmail'), { email })}</Text>
      {search.redirect && <Hidden name="redirect" value={search.redirect} />}
      <Field
        label={t('auth', 'signUp.invite')}
        name="invite"
        required
        defaultValue={invite ?? undefined}
        autoComplete="off"
        hint={
          lookup?.status === 'valid' && lookup.inviter ? (
            <Text size="sm" className="auth-tone--ok">
              {t('auth', 'signUp.inviteValid', { inviter: lookup.inviter.handle, left: lookup.usesLeft, max: lookup.maxUses })}
            </Text>
          ) : lookup && lookup.status !== 'valid' && !search.error?.startsWith('invite.') ? (
            // A refusal about the code is said under the field already (Field), so it is not said twice.
            <Text size="sm" className="auth-tone--error">
              {t('auth', `error.invite.${lookup.status}`)}
            </Text>
          ) : undefined
        }
      />
      <Field
        label={t('auth', 'signUp.username')}
        name="username"
        required
        defaultValue={search.username}
        autoComplete="username"
        placeholder={t('auth', 'signUp.usernamePlaceholder')}
        onInput={(event) => setName(event.currentTarget.value)}
        hint={rich(t('auth', 'finish.usernameHint'), {
          handle: (
            <Text variant="label" size="sm">
              @{name.trim() || 'name'}@{host}
            </Text>
          ),
        })}
      />
      <div className="auth-dob">
        <Text as="span" variant="label" size="md" id={`${dob}-label`}>
          {t('auth', 'signUp.dob')}
        </Text>
        <Group aria-labelledby={`${dob}-label`} aria-describedby={`${dob}-hint`} className="auth-dob__parts">
          <Field
            label={t('auth', 'signUp.day')}
            name="day"
            inputMode="numeric"
            maxLength={2}
            required
            placeholder={t('auth', 'signUp.dayPlaceholder')}
          />
          <Select label={t('auth', 'signUp.month')} name="month" required defaultValue="" placeholder="" items={months} />
          <Field
            label={t('auth', 'signUp.year')}
            name="year"
            inputMode="numeric"
            maxLength={4}
            required
            placeholder={t('auth', 'signUp.yearPlaceholder')}
          />
        </Group>
        <Text as="span" size="sm" color="muted" id={`${dob}-hint`}>
          {t('auth', 'signUp.dobHint')}
        </Text>
      </div>
      <Checkbox name="terms" required>
        {/* One span: the label lays its children out as flex items. */}
        <span>
          {rich(t('auth', 'signUp.terms'), {
            terms: <Link href="/terms">{t('auth', 'signUp.termsLink')}</Link>,
            privacy: <Link href="/privacy">{t('auth', 'signUp.privacyLink')}</Link>,
            rules: <Link href="/rules">{t('auth', 'signUp.rulesLink')}</Link>,
          })}
        </span>
      </Checkbox>
      <FormActions
        aside={
          <Text as="p" size="sm" color="muted">
            {t('auth', 'finish.notYou')}{' '}
            <Link href={withQuery('/auth/sign-up', { invite: invite ?? undefined })}>{t('auth', 'finish.startAgain')}</Link>
          </Text>
        }
      >
        <Button type="submit" variant="primary">
          {t('auth', 'signUp.submit')}
        </Button>
      </FormActions>
    </AuthForm>
  );
}
