import { confirmAction, hasPassword, requestActionCode } from '@peblish/core/identity/action-code';
import { deleteAccountAs } from '@peblish/core/identity/delete';
import { lastUsableAdmin } from '@peblish/core/identity/last-admin';
import { localHandles } from '@peblish/core/identity/handles';
import { Button } from '@peblish/ui/components/button';
import { Link } from '@peblish/ui/components/link';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { useTranslate } from '../../../i18n/use-translate.ts';
import {
  clientIp,
  forbidden,
  formSession,
  pageSession,
  principalOf,
  readForm,
  sameOrigin,
  signedOutCookies,
} from '../../../server/auth.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { asFormError } from '../../auth/-ui/errors.ts';
import { AuthForm, Field } from '../../auth/-ui/form.tsx';
import { SearchText } from '../../auth/-route.ts';
import { useDate } from '../../auth/-ui/page.tsx';
import { Badge } from '@peblish/ui/components/badge';
import { FactList } from '@peblish/ui/components/fact-list';
import { settingsHead } from '../-head.ts';
import { EmailCodeField, SendCodeForm } from '../-ui/email-code.tsx';
import { AppearanceSection } from './-appearance.tsx';
import { SettingsLayout, SettingsSection, settingsPending } from './-nav.tsx';
import { ownHeader } from '../../../shell/view-header.tsx';

// ?sent=delete: a code went out for the deletion (EmailCodeField).
const Search = type({ 'error?': SearchText, 'sent?': SearchText });
// The password, or for an account without one the emailed delete code: core checks which the account needs.
const Body = type({ intent: "'delete'", confirm: 'string', password: 'string' })
  .or({ intent: "'delete'", confirm: 'string', code: 'string' })
  .or({ intent: "'send-code'", for: "'delete'" });
const page = '/settings/account';

const loadAccount = createServerFn({ method: 'GET' }).handler(async () => {
  const session = await pageSession();
  if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: '/settings/account' } });
  const { handle } = await localHandles();
  return {
    ...session.view,
    handle: handle(session.view.name).handle,
    email: session.email,
    admin: session.role === 'admin',
    hasPassword: await hasPassword(session.view.userId),
  };
});

export const Route = createFileRoute('/settings/account/')({
  validateSearch: Search,
  loader: () => loadAccount(),
  head: settingsHead,
  staticData: ownHeader,
  pendingComponent: settingsPending((t) => t('settings', 'account.title')),
  component: Account,
  server: {
    handlers: {
      // Deleting the account: the username typed again and the password (or, without one, an emailed code), then
      // account.delete. confirmAction is the only gate: core's deletion has none of its own.
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const { session, reply } = await formSession(request);
        if (!session) return reply({ redirect: '/auth/sign-in?redirect=%2Fsettings%2Faccount' });
        const body = Body(await readForm(request));
        const back = { back: page };
        if (body instanceof type.errors) return reply({ error: 'form.invalid', ...back });
        // The deletion's emailed code is bound to this session.
        const asked = { userId: session.view.userId, sessionId: session.sessionId, action: 'delete', ip: clientIp(request) } as const;
        if (body.intent === 'send-code') {
          const mailed = await requestActionCode(asked);
          if (!mailed.ok) return reply({ error: mailed.reason, ...back });
          return reply({ redirect: `${page}?sent=delete#delete` });
        }
        const keep = { keep: { sent: 'code' in body ? 'delete' : undefined } };
        // Checked first, so a typo spends no code.
        if (body.confirm.trim() !== session.view.name) return reply({ error: 'confirm.mismatch', ...back, ...keep });
        // The last usable admin may not go: said before a password or code is spent (core decides again under its lock).
        if (await lastUsableAdmin(session.view.userId)) return reply({ error: 'admin.last', ...back, ...keep });
        // Wrong passwords and codes count against the account and the address (core), a right password is refunded.
        const confirmed = await confirmAction({
          ...asked,
          confirmation: 'password' in body ? { password: body.password } : { code: body.code },
        });
        if (!confirmed.ok) return reply({ error: confirmed.reason, ...back, ...keep });
        const deleted = await deleteAccountAs(principalOf(session.view), session.view.actorId, 'owner request');
        // A second submit that lost the race to the first finds the account already gone: done too.
        if (!deleted.ok && deleted.reason !== 'auth.actor_deleted')
          return reply({ error: asFormError(deleted.reason) ?? 'generic', ...back });
        return reply({ redirect: '/', cookies: await signedOutCookies() });
      },
    },
  },
});

function Account() {
  const { t } = useTranslate();
  const account = Route.useLoaderData();
  const search = Route.useSearch();
  const date = useDate();
  useRouteHydrated();
  return (
    <SettingsLayout admin={account.admin} title={t('settings', 'account.title')}>
      <div className="settings__section">
        <div className="settings__body">
          <FactList
            items={[
              { label: t('settings', 'account.username'), value: <Text variant="mono">@{account.handle}</Text> },
              {
                label: t('settings', 'account.email'),
                value: (
                  <span className="settings__row-name">
                    {account.email}
                    {account.emailVerified ? (
                      <Badge tone="success">{t('settings', 'account.verified')}</Badge>
                    ) : (
                      <>
                        <Badge tone="warning">{t('settings', 'account.unverified')}</Badge>
                        <Link href="/auth/verify">{t('settings', 'account.verify')}</Link>
                      </>
                    )}
                  </span>
                ),
              },
              {
                label: t('settings', 'account.age'),
                value: account.ageDeclaredAt
                  ? t('settings', 'account.declared', { date: date(account.ageDeclaredAt) })
                  : t('settings', 'account.notDeclared'),
              },
            ]}
          />
          <form method="post" action="/auth/sign-out">
            <Button type="submit" variant="neutral">
              {t('settings', 'account.signOut')}
            </Button>
          </form>
        </div>
      </div>
      {/* Delete account stays the tab's last section. */}
      <AppearanceSection />
      <SettingsSection id="delete" title={t('settings', 'account.deleteTitle')}>
        <Text as="p" color="muted">
          {t('settings', 'account.deleteBody')}
        </Text>
        <AuthForm action={page} label={t('settings', 'account.deleteTitle')} error={asFormError(search.error)}>
          <Field label={t('settings', 'account.confirm')} name="confirm" required autoComplete="off" placeholder={account.name} />
          {account.hasPassword ? (
            <Field label={t('settings', 'account.password')} name="password" type="password" required autoComplete="current-password" />
          ) : (
            <EmailCodeField action="delete" email={account.email} sent={search.sent === 'delete'} />
          )}
          {/* The intent rides on the submit button, which also submits on Enter (the form's default button). */}
          <Button type="submit" variant="danger" name="intent" value="delete">
            {t('settings', 'account.delete')}
          </Button>
        </AuthForm>
        {!account.hasPassword && <SendCodeForm action="delete" page={page} />}
      </SettingsSection>
    </SettingsLayout>
  );
}
