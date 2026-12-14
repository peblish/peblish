import type { AdminCandidate, AdminRow as Admin } from '@peblish/core/admins/read';
import { Badge } from '@peblish/ui/components/badge';
import { Button } from '@peblish/ui/components/button';
import { ButtonLink } from '@peblish/ui/components/button-link';
import { Card } from '@peblish/ui/components/card';
import { Handle } from '@peblish/ui/components/handle';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { TextAreaField } from '@peblish/ui/components/text-area';
import { TextField } from '@peblish/ui/components/text-field';
import type { ActorRef } from '@peblish/schema/views';
import { createFileRoute } from '@tanstack/react-router';
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { alwaysFresh } from '../../../shell/kept-pages.ts';
import { adminPaths, userPath } from '../../../shell/paths.ts';
import { headTitle } from '../../../shell/title.ts';
import { authHead } from '../../auth/-route.ts';
import { CodeField, Hidden, rich } from '../../auth/-ui/form.tsx';
import { useDate } from '../../auth/-ui/page.tsx';
import { Denial } from '../-denial.tsx';
import { AdminPage, ownHeader } from '../-page.tsx';
import { adminPending } from '../-pending.tsx';
import { AdminRow, AdminRows, Whole } from '../-rows.tsx';
import { type AdminsData, loadAdmins } from './-load.ts';
import { handleAdminsPost } from './-post.ts';
import { type AdminsError, asAdminsError } from './-shared.ts';
import adminsCss from './-ui/admins.css?url';

// /admin/admins: the Admins tab (mock A, 2026-12-12). A form to make someone of this instance an
// admin by handle: Check opens a card that says whether they can be one, and takes the acting
// admin's current authenticator code. Below, the admins, each with Remove, and Step down on the
// viewer's own row while another usable admin remains; Remove and Step down open their card under
// the list (?remove=<person id>) with an optional reason and the code. The forms post to this
// route (-post.ts), which answers 303 back here; a refusal comes back with ?error= and the card
// open again, its code field empty.

type Search = { person?: string; remove?: string; error?: string; granted?: string; removed?: string };

const parseSearch = (raw: Record<string, unknown>): Search => {
  const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : undefined);
  const keys = ['person', 'remove', 'error', 'granted', 'removed'] as const;
  return Object.fromEntries(keys.flatMap((key) => (text(raw[key]) === undefined ? [] : [[key, text(raw[key])]])));
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute('/admin/admins/')({
  validateSearch: parseSearch,
  loaderDeps: ({ search }) => ({
    ...(search.person !== undefined && { person: search.person }),
    ...(search.granted && uuid.test(search.granted) && { granted: search.granted }),
    ...(search.removed && uuid.test(search.removed) && { removed: search.removed }),
  }),
  // Always fresh (shell/kept-pages.ts): every arrival asks for the admins as they are now.
  ...alwaysFresh,
  loader: ({ deps }) => loadAdmins({ data: deps }),
  head: (context) => ({
    meta: headTitle(context, 'admins', 'title'),
    links: [...authHead().links, { rel: 'stylesheet', href: adminsCss }],
  }),
  staticData: ownHeader,
  pendingComponent: adminPending((t) => t('admins', 'title'), 'list'),
  component: Admins,
  server: { handlers: { POST: ({ request }) => handleAdminsPost(request) } },
});

function Admins() {
  const { t } = useTranslate();
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  useRouteHydrated();
  if (data.access !== 'ok')
    return (
      <AdminPage title={t('admins', 'title')} className="admins-page">
        <Denial
          access={data.access}
          copy={{
            needsTwoFactor: t('admins', 'needsTwoFactor'),
            securityLink: t('admins', 'securityLink'),
            notAdmin: t('admins', 'notAdmin'),
          }}
        />
      </AdminPage>
    );
  return <AdminsPage data={data} search={search} />;
}

/**
 * A form sent once, as a plain navigation: from the press its submit button shows Mux's pending state and a
 * second press, or Enter, sends nothing, so a good code is not posted twice. A page Back brings out of the
 * browser's cache is freed again.
 */
function SendingForm({
  method,
  label,
  className,
  children,
}: {
  method: 'get' | 'post';
  label?: string;
  className: string;
  children: (busy: boolean) => ReactNode;
}) {
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      sending.current = false;
      setBusy(false);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  const once = (event: FormEvent<HTMLFormElement>) => {
    if (sending.current) return event.preventDefault();
    sending.current = true;
    setBusy(true);
  };
  return (
    <form method={method} action={adminPaths.admins} aria-label={label} className={className} onSubmit={once}>
      {children(busy)}
    </form>
  );
}

const personLink = (person: ActorRef) => (
  <Link href={userPath(person)}>
    <Handle prefix="@" handle={person.handle} />
  </Link>
);

function AdminsPage({ data, search }: { data: Extract<AdminsData, { access: 'ok' }>; search: Search }) {
  const { t } = useTranslate();
  const date = useDate();
  const { admins, candidate, me, done } = data;
  const error = search.error ? asAdminsError(search.error) : undefined;
  const removing = search.remove ? admins.find((admin) => admin.person.id === search.remove) : undefined;
  return (
    <AdminPage title={t('admins', 'title')} className="admins-page">
      {done && (
        <Notice tone="success" role="status" data-testid="admins-done">
          {rich(t('admins', done.kind), { handle: <Handle prefix="@" handle={done.handle} /> })}
        </Notice>
      )}
      <SendingForm method="get" className="admins-find">
        {(busy) => (
          <>
            <TextField
              name="person"
              label={t('admins', 'find')}
              placeholder={t('admins', 'findPlaceholder')}
              defaultValue={candidate ? ('missing' in candidate ? candidate.missing : `@${candidate.person.handle}`) : ''}
              description={t('admins', 'findHint')}
              required
            />
            <Button type="submit" variant="neutral" pending={busy} aria-busy={busy}>
              {t('admins', 'check')}
            </Button>
          </>
        )}
      </SendingForm>
      {candidate && 'missing' in candidate && (
        <Notice tone="warning" role="alert" data-testid="admin-missing">
          {t('admins', 'missing', { handle: candidate.missing })}
        </Notice>
      )}
      {candidate && 'person' in candidate && <GrantCard candidate={candidate} error={error} />}
      <div className="admins-head">
        <Text as="h2" variant="label" className="adm-section__title">
          {t('admins', 'list')}
        </Text>
        <Text as="p" size="sm" color="muted">
          {t('admins', admins.length === 1 ? 'count.one' : 'count.other', { count: admins.length })}
        </Text>
      </div>
      <AdminRows label={t('admins', 'list')} testId="admins-list">
        {admins.map((admin) => (
          <Row key={admin.person.id} admin={admin} mine={admin.person.id === me} date={date} others={admins} />
        ))}
      </AdminRows>
      {removing && <RemoveCard key={removing.person.id} admin={removing} self={removing.person.id === me} error={error} />}
      {search.remove && !removing && (
        <Notice tone="warning" role="alert" data-testid="remove-missing">
          {t('admins', 'removeMissing')}
        </Notice>
      )}
    </AdminPage>
  );
}

/**
 * Why the viewer is the last usable admin: no one else is an admin, or each other admin cannot use the
 * admin pages, named with the reason (two-factor off, a site ban).
 */
function lastNote(t: ReturnType<typeof useTranslate>['t'], me: Admin, admins: readonly Admin[]): ReactNode {
  const others = admins.filter((admin) => admin.person.id !== me.person.id);
  if (others.length === 0) return t('admins', 'lastNote');
  const why = others.map((admin) => (
    <Fragment key={admin.person.id}>
      {rich(t('admins', admin.banned ? 'why.banned' : 'why.twoFactorOff'), { handle: personLink(admin.person) })}
    </Fragment>
  ));
  const listed = why.flatMap((part, index) => (index === 0 ? [part] : [<Fragment key={`sep-${index}`}>; </Fragment>, part]));
  return rich(t('admins', 'lastNote.others'), { why: listed });
}

function Row({ admin, mine, date, others }: { admin: Admin; mine: boolean; date: (iso: string) => string; others: readonly Admin[] }) {
  const { t } = useTranslate();
  const { person, granted, last } = admin;
  const handle = `@${person.handle}`;
  return (
    <AdminRow
      testId="admin-row"
      title={personLink(person)}
      full={handle}
      status={
        (mine || last || !admin.twoFactor || admin.banned) && (
          <>
            {mine && <Badge tone="brand">{t('admins', 'you')}</Badge>}
            {last && <Badge tone="neutral">{t('admins', 'only')}</Badge>}
            {!admin.twoFactor && <Badge tone="warning">{t('admins', 'twoFactorOff')}</Badge>}
            {admin.banned && <Badge tone="danger">{t('admins', 'banned')}</Badge>}
          </>
        )
      }
      details={[
        granted ? t('admins', 'since', { date: date(granted.at) }) : t('admins', 'joined', { date: date(admin.joinedAt) }),
        granted?.by ? (
          <Whole key="by" full={`@${granted.by.handle}`}>
            {rich(t('admins', 'madeBy'), { who: personLink(granted.by) })}
          </Whole>
        ) : null,
      ]}
      end={
        !last && (
          <ButtonLink
            variant="neutral"
            size="sm"
            href={`${adminPaths.admins}?${new URLSearchParams({ remove: person.id })}#admin-remove`}
            aria-label={mine ? undefined : t('admins', 'removeFor', { handle })}
          >
            {t('admins', mine ? 'stepDown' : 'remove')}
          </ButtonLink>
        )
      }
    >
      {mine && last && (
        <Text as="p" size="sm" color="muted">
          {lastNote(t, admin, others)}
        </Text>
      )}
    </AdminRow>
  );
}

/** The refusal a post came back with, above the code field. */
function Refusal({ error }: { error: AdminsError | undefined }) {
  const { t } = useTranslate();
  if (!error) return null;
  return (
    <Notice tone="danger" role="alert" className="admins-wide" data-testid="admins-error">
      {t('admins', `error.${error}`)}
    </Notice>
  );
}

function GrantCard({ candidate, error }: { candidate: AdminCandidate; error: AdminsError | undefined }) {
  const { t, locale } = useTranslate();
  const { person, refusal, counts } = candidate;
  const month = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const about = [
    candidate.joinedAt ? t('admins', 'joinedMonth', { date: month.format(new Date(candidate.joinedAt)) }) : null,
    `${t('admins', counts.posts === 1 ? 'posts.one' : 'posts.other', { count: counts.posts })}, ${t('admins', counts.comments === 1 ? 'comments.one' : 'comments.other', { count: counts.comments })}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Card.Root variant="outlined" padding="sm" aria-label={t('admins', 'confirm')} role="region" data-testid="admin-confirm">
      <Card.Header>
        <Text as="h2" variant="title" size="sm">
          {rich(t('admins', 'confirmTitle'), { handle: personLink(person) })}
        </Text>
      </Card.Header>
      <Card.Body>
        {refusal ? (
          <div className="admins-stack">
            <Text as="p" size="sm" color="muted" className="admins-wide">
              {about}
            </Text>
            <Notice tone="warning" role="alert" className="admins-wide" data-testid="admin-refused">
              {rich(t('admins', `refused.${asAdminsError(refusal)}`), { handle: personLink(person) })}
            </Notice>
          </div>
        ) : (
          <SendingForm method="post" label={t('admins', 'grantForm')} className="admins-stack">
            {(busy) => (
              <>
                <Text as="p" className="admins-wide">
                  {t('admins', 'powers')}
                </Text>
                <div className="admins-line">
                  <Badge tone="success">{t('admins', 'twoFactorOn')}</Badge>
                  <Text as="p" size="sm" color="muted">
                    {about}
                  </Text>
                </div>
                <Refusal error={error} />
                <CodeField label={t('admins', 'code')} hint={t('admins', 'codeHint.grant')} required />
                <Hidden name="intent" value="grant" />
                <Hidden name="person" value={person.id} />
                <Hidden name="handle" value={`@${person.handle}`} />
                <div className="admins-line">
                  <Button type="submit" variant="primary" pending={busy} aria-busy={busy}>
                    {t('admins', 'grant')}
                  </Button>
                  <ButtonLink variant="neutral" href={adminPaths.admins}>
                    {t('admins', 'cancel')}
                  </ButtonLink>
                </div>
              </>
            )}
          </SendingForm>
        )}
      </Card.Body>
    </Card.Root>
  );
}

function RemoveCard({ admin, self, error }: { admin: Admin; self: boolean; error: AdminsError | undefined }) {
  const { t } = useTranslate();
  const kind = self ? 'stepDown' : 'remove';
  return (
    <Card.Root variant="outlined" padding="sm" id="admin-remove" data-testid="admin-remove">
      <Card.Header>
        <Text as="h2" variant="title" size="sm">
          {rich(t('admins', `${kind}.title`), { handle: personLink(admin.person) })}
        </Text>
      </Card.Header>
      <Card.Body>
        <SendingForm method="post" label={t('admins', `${kind}.form`)} className="admins-stack">
          {(busy) => (
            <>
              <Text as="p" className="admins-wide">
                {t('admins', `${kind}.body`)}
              </Text>
              <Refusal error={error} />
              <TextAreaField
                className="admins-wide admins-reason"
                label={t('admins', 'reason')}
                description={t('admins', 'reasonHint')}
                name="reason"
                rows={2}
                maxLength={10000}
              />
              <CodeField label={t('admins', 'code')} hint={t('admins', `codeHint.${kind}`)} required />
              <Hidden name="intent" value="revoke" />
              <Hidden name="person" value={admin.person.id} />
              <div className="admins-line">
                <Button type="submit" variant="danger" pending={busy} aria-busy={busy}>
                  {t('admins', `${kind}.submit`)}
                </Button>
                <ButtonLink variant="neutral" href={adminPaths.admins}>
                  {t('admins', 'cancel')}
                </ButtonLink>
              </div>
            </>
          )}
        </SendingForm>
      </Card.Body>
    </Card.Root>
  );
}
