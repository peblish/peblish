import { changeGoogleAs, type GoogleAdminView } from '@peblish/core/identity/google-config';
import { Badge } from '@peblish/ui/components/badge';
import { Breadcrumbs } from '@peblish/ui/components/breadcrumbs';
import { Button } from '@peblish/ui/components/button';
import { ButtonLink } from '@peblish/ui/components/button-link';
import { FactList } from '@peblish/ui/components/fact-list';
import { Input } from '@peblish/ui/components/input';
import { Notice } from '@peblish/ui/components/notice';
import { Switch } from '@peblish/ui/components/switch';
import { Text } from '@peblish/ui/components/text';
import { TextField } from '@peblish/ui/components/text-field';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { translatePlural } from '../../../../i18n/translate.ts';
import { useTranslate } from '../../../../i18n/use-translate.ts';
import { forbidden, formSession, principalOf, readForm, sameOrigin } from '../../../../server/auth.ts';
import { useRouteHydrated } from '../../../../shell/hydration.ts';
import { adminPaths } from '../../../../shell/paths.ts';
import { SearchText } from '../../../auth/-route.ts';
import { AdminPage, ownHeader } from '../../-page.tsx';
import { adminPending } from '../../-pending.tsx';
import { adminHead } from '../../settings/-head.ts';
import { AccessNotice, SectionTitle } from '../../settings/-ui.tsx';
import { GoogleBadge, googleState, MembersLine, PrivacyReminder, RedirectUri, type GoogleState } from '../-google.tsx';
import { signInData } from '../-load.ts';

// Google sign-in's own page under the Sign-in tab (pick B): the redirect URI, the client ID, the
// secret (write-only: once saved only "Saved" and Replace, never the value), and the switch, in one
// plain form: 303 to ?saved=1, or back with ?error=settings.invalid&fields=<the refused fields> and
// what was typed, except the secret, which never rides in an address. Replace (?replace=1) and the
// removal step (?remove=1) are addresses too, so all of it works without scripts. While the
// server variables manage Google the page is read only.

const path = `${adminPaths.signIn}/google`;
const Search = type({
  'saved?': SearchText,
  'error?': SearchText,
  'fields?': SearchText,
  'clientId?': SearchText,
  'enabled?': "'on' | 'off'",
  'replace?': SearchText,
  'remove?': SearchText,
});
const Body = type({ intent: "'save'", 'clientId?': 'string', 'secret?': 'string', 'enabled?': 'string' }).or({ intent: "'remove'" });
/** The GET form the form's Remove button submits: the removal step, with or without scripts. */
const REMOVE_STEP = 'google-remove-step';

const loadGoogle = createServerFn({ method: 'GET' }).handler(() => signInData(path));

export const Route = createFileRoute('/admin/sign-in/google/')({
  validateSearch: Search,
  loader: () => loadGoogle(),
  head: adminHead('google.title'),
  staticData: ownHeader,
  pendingComponent: adminPending((t) => t('admin', 'google.title'), 'form'),
  component: GooglePage,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const { session, reply } = await formSession(request);
        if (!session) return reply({ redirect: `/auth/sign-in?redirect=${encodeURIComponent(path)}` });
        const body = Body(await readForm(request));
        if (body instanceof type.errors) return reply({ redirect: `${path}?error=settings.invalid` });
        const principal = principalOf(session.view);
        if (body.intent === 'remove') {
          const removed = await changeGoogleAs(principal, { kind: 'remove' });
          return reply({
            redirect: removed.ok ? `${adminPaths.signIn}?removed=1` : `${path}?${new URLSearchParams({ error: removed.reason })}`,
          });
        }
        const enabled = body.enabled === 'on';
        const clientId = body.clientId ?? '';
        const saved = await changeGoogleAs(principal, { kind: 'save', clientId, secret: body.secret ?? null, enabled });
        if (saved.ok) return reply({ redirect: `${path}?saved=1` });
        const back = new URLSearchParams({ error: saved.reason });
        if (saved.fields.length > 0) {
          back.set('fields', saved.fields.join(' '));
          back.set('clientId', clientId);
          back.set('enabled', enabled ? 'on' : 'off');
        }
        return reply({ redirect: `${path}?${back}` });
      },
    },
  },
});

function GooglePage() {
  const { t } = useTranslate();
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  useRouteHydrated();
  if (data.access !== 'ok') return <AccessNotice access={data.access} title={t('admin', 'google.title')} />;
  const { google } = data;
  const state = googleState(google);
  const trail = (
    <Breadcrumbs
      aria-label={t('admin', 'google.trail')}
      items={[{ label: t('admin', 'signin.title'), href: adminPaths.signIn }, { label: t('admin', 'google.title') }]}
    />
  );
  if (search.remove && state !== 'server' && state !== 'none')
    return (
      <AdminPage title={t('admin', 'google.title')} className="adm-page">
        {trail}
        <RemoveStep google={google} />
      </AdminPage>
    );
  return (
    <AdminPage title={t('admin', 'google.title')} className="adm-page">
      {trail}
      {search.saved && (
        <Notice role="status" tone="success">
          {t('admin', 'google.saved')}
        </Notice>
      )}
      {search.error && (
        <Notice role="alert" tone="danger">
          {t('admin', 'google.failed')}
        </Notice>
      )}
      {state === 'server' && (
        <Notice tone="neutral" title={t('admin', 'google.server.title')}>
          {t('admin', 'google.server', { id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET' })}
        </Notice>
      )}
      {google.lone && (
        <Notice tone="warning" title={t('admin', 'google.lone.title')}>
          {t('admin', 'google.lone', { name: google.lone })}
        </Notice>
      )}
      {state === 'broken' && <Notice tone="danger">{t('admin', 'google.broken')}</Notice>}
      {state === 'none' ? (
        <>
          <Text as="p">{t('admin', 'google.intro')}</Text>
          {google.linked > 0 && <MembersLine google={google} state={state} />}
        </>
      ) : (
        <div className="adm-line">
          <GoogleBadge state={state} />
          <MembersLine google={google} state={state} />
        </div>
      )}
      {(state === 'on' || state === 'server') && <PrivacyReminder />}
      {state === 'server' ? <ServerManaged google={google} /> : <GoogleForm google={google} state={state} />}
    </AdminPage>
  );
}

/** The form: what is saved, or what was typed when a save was refused. */
function GoogleForm({ google, state }: { google: GoogleAdminView; state: GoogleState }) {
  const { t } = useTranslate();
  const search = Route.useSearch();
  const refused = new Set(search.fields?.split(' '));
  const typing = refused.size > 0;
  // A saved secret shows as Saved with Replace, unless the admin asked to replace it, a save just refused it, or it no longer unseals.
  const secretField = !google.secretSaved || Boolean(search.replace) || refused.has('secret') || state === 'broken';
  return (
    <>
      <form className="adm-form" method="post" action={path} noValidate aria-label={t('admin', 'google.formLabel')}>
        <Input.Input type="hidden" name="intent" value="save" />
        <RedirectUri uri={google.returnUri} />
        <TextField
          label={t('admin', 'google.clientId')}
          name="clientId"
          defaultValue={typing ? (search.clientId ?? '') : google.clientId}
          placeholder="….apps.googleusercontent.com"
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          invalid={refused.has('clientId')}
          {...(refused.has('clientId') && { errorMessage: t('admin', 'google.clientId.invalid') })}
        />
        {secretField ? (
          <TextField
            label={t('admin', 'google.secret')}
            name="secret"
            type="password"
            autoComplete="new-password"
            maxLength={200}
            {...(google.secretSaved && { description: t('admin', 'google.secret.replaces') })}
            invalid={refused.has('secret')}
            {...(refused.has('secret') && { errorMessage: t('admin', 'google.secret.missing') })}
          />
        ) : (
          <div className="adm-secret">
            <Text as="p" variant="label" size="md">
              {t('admin', 'google.secret')}
            </Text>
            <div className="adm-line">
              <Badge tone="success">{t('admin', 'google.secret.saved')}</Badge>
              <Text size="sm" color="muted">
                {t('admin', 'google.secret.never')}
              </Text>
              <ButtonLink href={`${path}?replace=1`} size="sm" variant="neutral">
                {t('admin', 'google.secret.replace')}
              </ButtonLink>
            </div>
          </div>
        )}
        <Switch
          label={t('admin', 'google.enabled')}
          description={t('admin', 'google.enabled.hint')}
          name="enabled"
          value="on"
          defaultSelected={typing ? search.enabled === 'on' : google.enabled}
        />
        <div className="adm-actions">
          <Text color="muted" size="sm">
            {t('admin', 'settings.save.hint')}
          </Text>
          {state !== 'none' && (
            <Button type="submit" form={REMOVE_STEP} variant="danger-ghost">
              {t('admin', 'google.remove')}
            </Button>
          )}
          <Button type="submit" variant="primary">
            {t('admin', 'google.save')}
          </Button>
        </div>
      </form>
      <form id={REMOVE_STEP} method="get" action={path} hidden>
        <Input.Input type="hidden" name="remove" value="1" />
      </form>
    </>
  );
}

/** The server's configuration, read only: its client ID, never its secret. */
function ServerManaged({ google }: { google: GoogleAdminView }) {
  const { t } = useTranslate();
  return (
    <div className="adm-form">
      <RedirectUri uri={google.returnUri} />
      <TextField label={t('admin', 'google.clientId')} value={google.clientId} readOnly />
      <div className="adm-secret">
        <Text as="p" variant="label" size="md">
          {t('admin', 'google.secret')}
        </Text>
        <div className="adm-line">
          <Badge tone="neutral">{t('admin', 'signin.state.server')}</Badge>
        </div>
      </div>
      <Switch label={t('admin', 'google.enabled')} description={t('admin', 'google.enabled.hint')} defaultSelected disabled />
    </div>
  );
}

/** Removing: a step of its own, saying what happens to the members who use Google. */
function RemoveStep({ google }: { google: GoogleAdminView }) {
  const { t, locale } = useTranslate();
  const body =
    google.withoutPassword === 0
      ? t('admin', 'google.remove.body.none')
      : translatePlural(locale, 'admin', 'google.remove.body', google.withoutPassword);
  return (
    <section className="adm-section" aria-labelledby="google-remove">
      <SectionTitle id="google-remove">{t('admin', 'google.remove.title')}</SectionTitle>
      <Text as="p">{body}</Text>
      <FactList
        items={[
          {
            key: 'id',
            label: t('admin', 'google.clientId'),
            value: (
              <Text variant="mono" size="sm">
                {google.clientId}
              </Text>
            ),
          },
          {
            key: 'members',
            label: t('admin', 'google.remove.members'),
            value: t('admin', 'google.remove.membersValue', { linked: google.linked, without: google.withoutPassword }),
          },
        ]}
      />
      <form method="post" action={path} className="adm-actions">
        <Input.Input type="hidden" name="intent" value="remove" />
        <ButtonLink href={path} variant="neutral">
          {t('admin', 'google.cancel')}
        </ButtonLink>
        <Button type="submit" variant="danger">
          {t('admin', 'google.remove')}
        </Button>
      </form>
    </section>
  );
}
