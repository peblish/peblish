import { requestActionCode } from '@peblish/core/identity/action-code';
import { listTokens } from '@peblish/core/identity/api-tokens';
import { auth, authErrorCode } from '@peblish/core/identity/auth';
import { googleEnabled, startGoogle } from '@peblish/core/identity/google';
import { localHandles } from '@peblish/core/identity/handles';
import { lastUsableAdmin } from '@peblish/core/identity/last-admin';
import { deviceSessions, revokeSession } from '@peblish/core/identity/session';
import { addPassword, signInMethods, unlinkGoogle } from '@peblish/core/identity/sign-in-methods';
import { attempt } from '@peblish/core/identity/throttle';
import {
  changePasswordAs,
  confirmTotpSetup,
  pendingTotp,
  startTotpSetup,
  takeRecoveryCodes,
  turnOffTwoFactor,
} from '@peblish/core/identity/two-factor';
import type { DeviceSession } from '@peblish/schema/session';
import { Button } from '@peblish/ui/components/button';
import { Card } from '@peblish/ui/components/card';
import { Checkbox } from '@peblish/ui/components/checkbox';
import { Link } from '@peblish/ui/components/link';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { useState } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { clientIp, forbidden, formSession, forwardedHeaders, pageSession, readForm, sameOrigin } from '../../../server/auth.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { asFormError, type FormError } from '../../auth/-ui/errors.ts';
import { AuthForm, CodeField, Field, Hidden } from '../../auth/-ui/form.tsx';
import { GoogleButton } from '../../auth/-ui/google-button.tsx';
import { SearchText } from '../../auth/-route.ts';
import { QrCode } from '../../auth/-ui/qr.tsx';
import { settingsHead } from '../-head.ts';
import { EmailCodeField, SendCodeForm } from '../-ui/email-code.tsx';
import { SettingsLayout, SettingsSection, settingsPending } from '../account/-nav.tsx';
import { Badge } from '@peblish/ui/components/badge';
import { Notice } from '@peblish/ui/components/notice';
import { takesOnce } from '../../../shell/kept-pages.ts';
import { ownHeader } from '../../../shell/view-header.tsx';

const Search = type({
  'error?': SearchText,
  'form?': SearchText,
  'saved?': SearchText,
  // The action an emailed code went out for (EmailCodeField); link=google opens Link Google's confirmation; google=linked
  // is where Google's return lands after linking (/auth/google/return).
  'sent?': SearchText,
  'link?': SearchText,
  'google?': SearchText,
});

// Two-factor on and off and Link Google take the password, or for an account without one the emailed action code
// (core checks which the account needs, so the wrong kind is refused there).
const Body = type({ intent: "'password'", current: 'string', next: 'string' })
  .or({ intent: "'totp-start'", password: 'string' })
  .or({ intent: "'totp-start'", code: 'string' })
  .or({ intent: "'totp-verify'", code: 'string' })
  .or({ intent: "'totp-off'", password: 'string' })
  .or({ intent: "'totp-off'", code: 'string' })
  .or({ intent: "'revoke'", session: 'string.uuid' })
  .or({ intent: "'revoke-others'" })
  .or({ intent: "'send-code'", for: "'two-factor-on' | 'two-factor-off' | 'add-password' | 'link-google'" })
  .or({ intent: "'add-password'", next: 'string', code: 'string' })
  .or({ intent: "'google-link'", password: 'string' })
  .or({ intent: "'google-link'", code: 'string' })
  .or({ intent: "'google-unlink'" });

const page = '/settings/security';

/** Each emailed code's form: its intent (an error names it, ?form=) and its place on the page. */
const codeForm = {
  'two-factor-on': { form: 'totp-start', anchor: 'two-factor' },
  'two-factor-off': { form: 'totp-off', anchor: 'two-factor' },
  'add-password': { form: 'add-password', anchor: 'sec-password' },
  'link-google': { form: 'google-link', anchor: 'link-google' },
} as const;

const loadSecurity = createServerFn({ method: 'GET' }).handler(async () => {
  const session = await pageSession();
  if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: '/settings/security' } });
  const { userId, twoFactorEnabled } = session.view;
  const { host } = await localHandles();
  return {
    host,
    email: session.email,
    admin: session.role === 'admin',
    twoFactorEnabled,
    // Both belong to this session: the one that started the setup, and the one confirming it handed out.
    setup: twoFactorEnabled ? null : await pendingTotp(userId, session.sessionId, session.email),
    // Consumed here: the codes show on the first view after confirming, and never again.
    recoveryCodes: twoFactorEnabled ? await takeRecoveryCodes(userId, session.sessionId) : null,
    sessions: await deviceSessions(userId, session.sessionId),
    methods: await signInMethods(userId),
    googleEnabled: await googleEnabled(),
    // A password change revokes every API token (identity/two-factor.ts); the form says so when there are live ones.
    liveTokens: (await listTokens(userId)).some((token) => token.revokedAt === null && token.expiresAt.getTime() > Date.now()),
  };
});

/** better-auth's codes for a wrong password or code on this page. */
function pageError(code: string | undefined): FormError {
  if (code === 'INVALID_PASSWORD') return 'password.wrong';
  if (code === 'PASSWORD_TOO_SHORT') return 'password.too_short';
  if (code === 'PASSWORD_TOO_LONG') return 'password.too_long';
  if (code === 'INVALID_CODE') return 'two_factor.invalid_code';
  // Core's refusals of an emailed action code (identity/two-factor.ts) carry the refusal itself.
  if (code === 'code.invalid' || code === 'code.expired' || code === 'rate.limited') return code;
  // The last usable admin may not turn two-factor off (core identity/last-admin.ts).
  if (code === 'admin.last' || code === 'admin.busy') return code;
  return 'generic';
}

export const Route = createFileRoute('/settings/security/')({
  validateSearch: Search,
  // Never fetched ahead or kept: its loader takes the recovery codes, shown once (shell/kept-pages.ts).
  ...takesOnce,
  loader: { handler: () => loadSecurity(), staleReloadMode: 'blocking' },
  head: settingsHead,
  staticData: ownHeader,
  pendingComponent: settingsPending((t) => t('settings', 'security.title')),
  component: Security,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const { session, reply } = await formSession(request);
        if (!session) return reply({ redirect: '/auth/sign-in?redirect=%2Fsettings%2Fsecurity' });
        // A revoke form names its session in the address; every other field is in the body, which wins.
        const body = Body({ ...Object.fromEntries(new URL(request.url).searchParams), ...(await readForm(request)) });
        if (body instanceof type.errors) return reply({ error: 'form.invalid', back: '/settings/security' });
        const api = (await auth()).api;
        const headers = forwardedHeaders(request);
        const ip = clientIp(request);
        const { userId } = session.view;
        // A refusal of a form confirmed by an emailed code keeps ?sent=, so its field still says where the code went.
        const sent = (action: keyof typeof codeForm) => ('code' in body && body.intent !== 'totp-verify' ? action : undefined);
        // Errors name their form, so the message shows next to it (?form=).
        const failed = async (error: unknown) => {
          const code = authErrorCode(error);
          if (code === undefined) throw error;
          // Refused for the admins' sake once the password was found right (core's locked section): the try is given back.
          if (code === 'admin.last' || code === 'admin.busy') await counted?.refund();
          const action = body.intent === 'totp-start' ? 'two-factor-on' : body.intent === 'totp-off' ? 'two-factor-off' : undefined;
          return reply({ error: pageError(code), back: page, keep: { form: body.intent, sent: action && sent(action) } });
        };
        // The intents that take the password here: wrong ones count against the account and the
        // address (identity/throttle.ts), a right one is refunded. Core throttles emailed codes, and
        // Link Google's password (confirmAction), itself.
        // The last usable admin may not turn two-factor off: said before a password attempt is spent (core decides again under its lock).
        if (body.intent === 'totp-off' && (await lastUsableAdmin(userId)))
          return reply({ error: 'admin.last', back: page, keep: { form: body.intent } });
        const counted =
          body.intent === 'password' || ((body.intent === 'totp-start' || body.intent === 'totp-off') && 'password' in body)
            ? await attempt('password', { ip, id: userId })
            : null;
        if (counted?.allowed === false) return reply({ error: 'rate.limited', back: page, keep: { form: body.intent } });
        try {
          switch (body.intent) {
            case 'password': {
              // Other sessions end and every API token is revoked; this one gets a fresh cookie (and keeps its two-factor mark).
              const cookies = await changePasswordAs(session.sessionId, headers, { current: body.current, next: body.next });
              await counted?.refund();
              return reply({ redirect: `${page}?saved=password`, cookies });
            }
            case 'totp-start':
              await startTotpSetup(session.sessionId, userId, headers, 'password' in body ? body.password : { code: body.code, ip });
              await counted?.refund();
              return reply({ redirect: page });
            case 'totp-verify': {
              // Only confirms a setup in progress; once two-factor is on this changes nothing.
              const cookies = await confirmTotpSetup(userId, session.sessionId, headers, body.code.replace(/\s/g, ''));
              return reply({ redirect: page, cookies: cookies ?? [] });
            }
            case 'totp-off': {
              // Also revokes the API tokens made in a session that passed two-factor.
              const cookies = await turnOffTwoFactor(userId, headers, 'password' in body ? body.password : { code: body.code, ip });
              await counted?.refund();
              return reply({ redirect: page, cookies });
            }
            case 'revoke':
              await revokeSession(userId, body.session);
              return reply({ redirect: page });
            case 'revoke-others':
              await api.revokeOtherSessions({ headers });
              return reply({ redirect: page });
            case 'send-code': {
              // Mails a code for one action, bound to this session; the page then says where it went.
              const { form, anchor } = codeForm[body.for];
              const link: Record<string, string> = body.for === 'link-google' ? { link: 'google' } : {};
              const mailed = await requestActionCode({ userId, sessionId: session.sessionId, action: body.for, ip });
              if (!mailed.ok) return reply({ error: mailed.reason, back: page, keep: { form, ...link } });
              return reply({ redirect: `${page}?${new URLSearchParams({ ...link, sent: body.for })}#${anchor}` });
            }
            case 'add-password': {
              // Core checks the length before it spends the code.
              const added = await addPassword({ userId, sessionId: session.sessionId, headers, password: body.next, code: body.code, ip });
              if (!added.ok) return reply({ error: added.reason, back: page, keep: { form: body.intent, sent: 'add-password' } });
              return reply({ redirect: `${page}?saved=password-added`, cookies: added.cookies });
            }
            case 'google-link': {
              // Core confirms it (the password, or the link-google code, spent here) before the trip to Google, whose
              // return (/auth/google/return) links the account and comes back to `redirect`.
              const started = await startGoogle({
                intent: 'link',
                userId,
                sessionId: session.sessionId,
                confirmation: 'password' in body ? { password: body.password } : { code: body.code },
                ip,
                redirect: `${page}?google=linked`,
              });
              if (!started.ok)
                return reply({ error: started.reason, back: page, keep: { form: body.intent, link: 'google', sent: sent('link-google') } });
              return reply({ redirect: started.url, cookies: started.cookies });
            }
            case 'google-unlink':
              // The email stays a way in, so this never locks anyone out.
              await unlinkGoogle(userId);
              return reply({ redirect: `${page}?saved=google-unlinked` });
          }
        } catch (error) {
          return failed(error);
        }
      },
    },
  },
});

function Security() {
  const { t } = useTranslate();
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const errorFor = (form: string) => (search.form === form ? asFormError(search.error) : undefined);
  const sent = (action: string) => search.sent === action;
  useRouteHydrated();
  return (
    <SettingsLayout admin={data.admin} title={t('settings', 'security.title')}>
      <SignInMethods data={data} search={search} error={errorFor} sent={sent} />
      {data.methods.hasPassword ? (
        <SettingsSection id="sec-password" title={t('settings', 'security.password')}>
          {search.saved === 'password' && <Notice tone="success">{t('settings', 'security.changed')}</Notice>}
          {search.saved === 'password-added' && (
            <Notice tone="success" role="status">
              {t('settings', 'add.done')}
            </Notice>
          )}
          <AuthForm action={page} label={t('settings', 'security.password')} error={errorFor('password')}>
            <Field label={t('settings', 'security.current')} name="current" type="password" required autoComplete="current-password" />
            <Field
              label={t('settings', 'security.new')}
              name="next"
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
              hint={t('settings', 'security.newHint')}
            />
            {data.liveTokens && (
              <Text as="p" size="sm" color="muted">
                {t('tokens', 'security.password')}
              </Text>
            )}
            <Button type="submit" variant="primary" name="intent" value="password">
              {t('settings', 'security.change')}
            </Button>
          </AuthForm>
        </SettingsSection>
      ) : (
        <SettingsSection id="sec-password" title={t('settings', 'add.title')}>
          <Text as="p" color="muted">
            {data.methods.google ? t('settings', 'add.body') : t('settings', 'add.bodyEmail')}
          </Text>
          <AuthForm action={page} label={t('settings', 'add.title')} error={errorFor('add-password')}>
            <Field
              label={t('settings', 'security.new')}
              name="next"
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
              hint={t('settings', 'add.hint')}
            />
            <EmailCodeField action="add-password" email={data.email} sent={sent('add-password')} />
            <Button type="submit" variant="primary" name="intent" value="add-password">
              {t('settings', 'add.submit')}
            </Button>
          </AuthForm>
          <SendCodeForm action="add-password" page={page} />
        </SettingsSection>
      )}
      <TwoFactorSection data={data} error={errorFor} sent={sent} />
      <Sessions sessions={data.sessions} />
    </SettingsLayout>
  );
}

type SecurityData = ReturnType<typeof Route.useLoaderData>;
type SecuritySearch = ReturnType<typeof Route.useSearch>;
type FormErrorFor = (form: string) => FormError | undefined;

// Each form's intent rides on its submit button (name="intent"), which is also the button Enter
// presses, so no form needs a hidden field for it. Link Google's button is Google's own (GoogleButton,
// no name), so that form carries its intent in a hidden field.

/**
 * Every way into the account: the email (always: a code or a link whenever asked), Google (shown when
 * the instance offers it or one is linked) and the password. Link Google asks for the password, or an
 * emailed code, first (?link=google opens that, a plain GET so it works without scripts), then goes to Google.
 */
function SignInMethods({
  data,
  search,
  error,
  sent,
}: {
  data: SecurityData;
  search: SecuritySearch;
  error: FormErrorFor;
  sent: (action: string) => boolean;
}) {
  const { t } = useTranslate();
  const { methods } = data;
  const linking = methods.google === null && data.googleEnabled && search.link === 'google';
  return (
    <SettingsSection id="sign-in-methods" title={t('settings', 'methods.title')}>
      {search.google === 'linked' && methods.google && (
        <Notice tone="success" role="status">
          {t('settings', 'methods.linked')}
        </Notice>
      )}
      {search.saved === 'google-unlinked' && (
        <Notice tone="success" role="status">
          {t('settings', 'methods.unlinked')}
        </Notice>
      )}
      <ul className="settings__rows">
        <li data-testid="method-email">
          <div>
            <Text variant="label" size="md">
              {t('settings', 'methods.email')}
            </Text>
            <Text size="sm" color="muted">
              {t('settings', 'methods.emailDetail', { email: methods.email })}
            </Text>
          </div>
          <Text size="sm" color="muted">
            {t('settings', 'methods.alwaysOn')}
          </Text>
        </li>
        {(methods.google || data.googleEnabled) && (
          <li data-testid="method-google">
            <div>
              <Text variant="label" size="md">
                {t('settings', 'methods.google')}
              </Text>
              <Text size="sm" color="muted">
                {methods.google ? t('settings', 'methods.linkedAs', { email: methods.google.email }) : t('settings', 'methods.notLinked')}
              </Text>
            </div>
            {methods.google ? (
              <form method="post" action={page}>
                <Button type="submit" variant="neutral" size="sm" name="intent" value="google-unlink">
                  {t('settings', 'methods.unlink')}
                </Button>
              </form>
            ) : (
              !linking && (
                <form method="get" action={`${page}#link-google`}>
                  <Hidden name="link" value="google" />
                  <GoogleButton size="medium" label={t('settings', 'methods.continueGoogle')} />
                </form>
              )
            )}
          </li>
        )}
        <li data-testid="method-password">
          <div>
            <Text variant="label" size="md">
              {t('settings', 'methods.password')}
            </Text>
            <Text size="sm" color="muted">
              {methods.hasPassword ? t('settings', 'methods.set') : t('settings', 'methods.notSet')}
            </Text>
          </div>
          <Link href="#sec-password">{methods.hasPassword ? t('settings', 'methods.change') : t('settings', 'methods.add')}</Link>
        </li>
      </ul>
      {linking && (
        <div id="link-google" className="settings__body">
          <AuthForm action={page} label={t('settings', 'methods.linkTitle')} error={error('google-link')}>
            <Hidden name="intent" value="google-link" />
            <Text as="p" size="sm" color="muted">
              {t('settings', 'methods.linkBody')}
            </Text>
            {methods.hasPassword ? (
              <Field
                label={t('settings', 'methods.linkPassword')}
                name="password"
                type="password"
                required
                autoComplete="current-password"
              />
            ) : (
              <EmailCodeField action="link-google" email={methods.email} sent={sent('link-google')} />
            )}
            <div className="settings__actions">
              <GoogleButton size="medium" label={t('settings', 'methods.continueGoogle')} />
              <Link href={page}>{t('settings', 'methods.cancel')}</Link>
            </div>
          </AuthForm>
          {!methods.hasPassword && <SendCodeForm action="link-google" page={page} />}
        </div>
      )}
    </SettingsSection>
  );
}

function TwoFactorSection({ data, error, sent }: { data: SecurityData; error: FormErrorFor; sent: (action: string) => boolean }) {
  const { t } = useTranslate();
  const { hasPassword } = data.methods;
  return (
    <SettingsSection id="two-factor" title={t('settings', 'security.twoFactor')}>
      {data.twoFactorEnabled ? (
        <>
          <Text as="p" color="muted">
            <Badge tone="success">{t('settings', 'security.on')}</Badge> {t('settings', 'security.onBody')}
          </Text>
          {data.recoveryCodes && <RecoveryCodes codes={data.recoveryCodes} host={data.host} />}
          <AuthForm action={page} label={t('settings', 'security.turnOff')} error={error('totp-off')}>
            {hasPassword ? (
              <Field
                label={t('settings', 'security.offPassword')}
                name="password"
                type="password"
                required
                autoComplete="current-password"
                hint={t('settings', 'security.turnOffHint')}
              />
            ) : (
              <>
                <Text as="p" size="sm" color="muted">
                  {t('settings', 'security.turnOffHint')}
                </Text>
                <EmailCodeField action="two-factor-off" email={data.email} sent={sent('two-factor-off')} />
              </>
            )}
            <Button type="submit" variant="danger-neutral" name="intent" value="totp-off">
              {t('settings', 'security.turnOff')}
            </Button>
          </AuthForm>
          {!hasPassword && <SendCodeForm action="two-factor-off" page={page} />}
        </>
      ) : (
        <>
          <Text as="p" color="muted">
            <Badge tone="danger">{t('settings', 'security.off')}</Badge> {t('settings', 'security.offBody')}
          </Text>
          {data.setup ? (
            <ol className="settings__steps">
              <li>
                <Text variant="title" size="sm">
                  1
                </Text>
                <div>
                  <Text variant="title" size="sm">
                    {t('settings', 'security.scan')}
                  </Text>
                  <div className="settings__qr">
                    <QrCode value={data.setup.uri} label={t('settings', 'security.qr')} />
                    <div>
                      <Text as="p" size="sm" color="muted">
                        {t('settings', 'security.cantScan')}
                      </Text>
                      <Text as="p" variant="mono" data-testid="totp-key">
                        {data.setup.key.match(/.{1,4}/g)?.join(' ')}
                      </Text>
                      {/* Two lines with no gap between them, as one paragraph broken in two. */}
                      <div>
                        <Text as="p" size="sm" color="muted">
                          {t('settings', 'security.accountLine', { email: data.email })}
                        </Text>
                        <Text as="p" size="sm" color="muted">
                          {t('settings', 'security.issuerLine', { host: data.host })}
                        </Text>
                      </div>
                    </div>
                  </div>
                </div>
              </li>
              <li>
                <Text variant="title" size="sm">
                  2
                </Text>
                <div>
                  <Text variant="title" size="sm">
                    {t('settings', 'security.enterCode')}
                  </Text>
                  <AuthForm action={page} label={t('settings', 'security.enterCode')} error={error('totp-verify')}>
                    <CodeField label={t('settings', 'security.code')} required />
                    <Button type="submit" variant="primary" name="intent" value="totp-verify">
                      {t('settings', 'security.verify')}
                    </Button>
                  </AuthForm>
                </div>
              </li>
              <li>
                <Text variant="title" size="sm">
                  3
                </Text>
                <div>
                  <Text variant="title" size="sm">
                    {t('settings', 'security.saveCodes')}
                  </Text>
                </div>
              </li>
            </ol>
          ) : (
            <>
              <AuthForm action={page} label={t('settings', 'security.start')} error={error('totp-start')}>
                {hasPassword ? (
                  <Field
                    label={t('settings', 'security.startPassword')}
                    name="password"
                    type="password"
                    required
                    autoComplete="current-password"
                  />
                ) : (
                  <EmailCodeField action="two-factor-on" email={data.email} sent={sent('two-factor-on')} />
                )}
                <Button type="submit" variant="primary" name="intent" value="totp-start">
                  {t('settings', 'security.start')}
                </Button>
              </AuthForm>
              {!hasPassword && <SendCodeForm action="two-factor-on" page={page} />}
            </>
          )}
        </>
      )}
    </SettingsSection>
  );
}

/** Step 3, after confirming: the codes, shown once, with copy and download once hydrated. */
function RecoveryCodes({ codes, host }: { codes: string[]; host: string }) {
  const { t } = useTranslate();
  const [copied, setCopied] = useState(false);
  const text = `${host} recovery codes\n\n${codes.join('\n')}\n`;
  const download = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    link.download = `${host}-recovery-codes.txt`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <Card.Root variant="filled" padding="sm" className="settings__body">
      <Text as="p" variant="title" size="sm">
        {t('settings', 'security.saveCodes')}
      </Text>
      <ul className="settings__codes" aria-label={t('settings', 'security.codes')} data-testid="recovery-codes">
        {codes.map((code) => (
          <li key={code}>
            <Text variant="mono">{code}</Text>
          </li>
        ))}
      </ul>
      <div className="settings__actions">
        <Button
          variant="neutral"
          onActivate={() => {
            void navigator.clipboard.writeText(text).then(() => setCopied(true));
          }}
        >
          {copied ? t('settings', 'security.copied') : t('settings', 'security.copy')}
        </Button>
        <Button variant="neutral" onActivate={download}>
          {t('settings', 'security.download')}
        </Button>
      </div>
      <Checkbox description={t('settings', 'security.savedHint')}>{t('settings', 'security.saved')}</Checkbox>
      <Link href="/settings/security">{t('settings', 'security.done')}</Link>
    </Card.Root>
  );
}

function Sessions({ sessions }: { sessions: DeviceSession[] }) {
  const { locale, t } = useTranslate();
  const when = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  });
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <SettingsSection id="sec-sessions" title={t('settings', 'security.sessions')}>
      <ul className="settings__rows">
        {sessions.map((session) => {
          const device =
            session.browser && session.os
              ? t('settings', 'security.device', { browser: session.browser, os: session.os })
              : (session.browser ?? session.os ?? t('settings', 'security.unknownDevice'));
          const times = { active: when.format(new Date(session.lastActiveAt)), created: day.format(new Date(session.createdAt)) };
          return (
            <li key={session.id} data-testid="session">
              <div>
                <span className="settings__row-name">
                  <Text variant="label" size="md">
                    {device}
                  </Text>
                  {session.current && <Badge tone="warning">{t('settings', 'security.thisDevice')}</Badge>}
                </span>
                <Text size="sm" color="muted">
                  {session.ip ? t('settings', 'security.meta', { ip: session.ip, ...times }) : t('settings', 'security.metaNoIp', times)}
                </Text>
              </div>
              {session.current ? (
                <Text size="sm" color="muted">
                  {t('settings', 'security.currentSession')}
                </Text>
              ) : (
                // The session id rides in the address (the handler reads the query under the form).
                <form method="post" action={`/settings/security?${new URLSearchParams({ session: session.id })}`}>
                  <Button type="submit" variant="neutral" size="sm" name="intent" value="revoke">
                    {t('settings', 'security.revoke')}
                  </Button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {sessions.length > 1 && (
        <form method="post" action="/settings/security">
          <Button type="submit" variant="neutral" name="intent" value="revoke-others">
            {t('settings', 'security.revokeOthers')}
          </Button>
        </form>
      )}
    </SettingsSection>
  );
}
