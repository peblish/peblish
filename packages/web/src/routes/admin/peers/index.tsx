import type { PeerRow } from '@peblish/core/peers/read';
import { updatePeerAs } from '@peblish/core/peers/service';
import { Badge } from '@peblish/ui/components/badge';
import { Button } from '@peblish/ui/components/button';
import { Card } from '@peblish/ui/components/card';
import { EmptyState } from '@peblish/ui/components/empty-state';
import { BidiText } from '@peblish/ui/components/handle';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { TextField } from '@peblish/ui/components/text-field';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { type } from 'arktype';
import { useRef, useState, type FormEvent } from 'react';
import { translatePlural } from '../../../i18n/translate.ts';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { forbidden, formSession, principalOf, privateResponses, readForm, sameOrigin } from '../../../server/auth.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { adminPaths } from '../../../shell/paths.ts';
import { answer } from '../../post/-form.ts';
import { rich } from '../../auth/-ui/form.tsx';
import { useDate } from '../../auth/-ui/page.tsx';
import { errorKey } from '../../modlog/-ui/panels.tsx';
import { Denial } from '../-denial.tsx';
import { NoEnterSubmit } from '../-no-enter-submit.tsx';
import { changes, hostFrom, readBody } from './-act.ts';
import { loadPeers } from './-load.ts';
import peersCss from './-ui/peers.css?url';
import { headTitle } from '../../../shell/title.ts';
import { AdminPage, ownHeader } from '../-page.tsx';
import { adminPending } from '../-pending.tsx';
import { AdminRow, AdminRows } from '../-rows.tsx';
import { alwaysFresh } from '../../../shell/kept-pages.ts';

// /admin/peers: the Peers tab (R2 pick admin-tabs). Every instance we know of, with what this
// server does about it: its media (shown, or quarantined until approved again), its inbox
// (paused: the peer retries), blocked (everything stops). A new peer's media is shown, as on
// most fediverse servers, until an admin quarantines it. A peer purged before Purge was removed
// shows "media purged" and is offered Approve media like a quarantined one. Trusted-for-modlog
// is the settings tab's.
//
// The list only reads (two-line rows, ../-rows.tsx); a peer's controls (a reason box and one
// button per change) open below it for the peer chosen with ?peer=<host>, from the row's Controls
// link. A host in the address that is not in the list opens nothing and says so; anything but one
// host opens nothing.

const Search = (raw: Record<string, unknown>): { error?: string; peer?: string } => ({
  ...(typeof raw.error === 'string' ? { error: raw.error } : {}),
  ...(typeof raw.peer === 'string' ? { peer: raw.peer } : {}),
});

export const Route = createFileRoute('/admin/peers/')({
  validateSearch: Search,
  // Always fresh (shell/kept-pages.ts): every arrival asks for the peers as they are now.
  ...alwaysFresh,
  loader: () => loadPeers(),
  head: (context) => ({ meta: headTitle(context, 'peers', 'title'), links: [{ rel: 'stylesheet', href: peersCss }] }),
  staticData: ownHeader,
  pendingComponent: adminPending((t) => t('peers', 'title'), 'list'),
  component: Peers,
  server: {
    middleware: [privateResponses],
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const { session } = await formSession(request);
        const cookies = session?.setCookies ?? [];
        const back = adminPaths.peers;
        if (!session) return answer(request, cookies, { ok: false, reason: 'auth.required' }, back);
        const body = readBody(await readForm(request));
        if (typeof body === 'string') return answer(request, cookies, { ok: false, reason: body }, back);
        const reason = body.reason?.trim();
        const result = await updatePeerAs(principalOf(session.view), hostFrom(body.domain), {
          ...changes[body.intent],
          ...(reason ? { reason: reason.slice(0, 10_000) } : {}),
        });
        return answer(request, cookies, result.ok ? { ok: true } : { ok: false, reason: result.reason }, back);
      },
    },
  },
});

const Answer = type({ 'ok?': 'boolean', 'error?': 'string' });

/** A form that posts to this page and works without JavaScript (303 back); hydrated it posts by fetch and shows a refusal in place. */
function PeerForm({
  initialError,
  className,
  children,
}: {
  initialError?: string | undefined;
  className?: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslate();
  const router = useRouter();
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  // From a press until its answer and the reload are in, a second press posts nothing (Block twice).
  const sending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const body = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget, submitter)) if (typeof value === 'string') body.append(name, value);
    setBusy(true);
    try {
      const response = await fetch(adminPaths.peers, { method: 'POST', body, headers: { accept: 'application/json' } });
      const parsed = Answer(await response.json());
      if (parsed instanceof type.errors) return setError('generic');
      if (parsed.ok) {
        setError(undefined);
        await router.invalidate();
      } else setError(parsed.error ?? 'generic');
    } catch {
      setError('network');
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }
  return (
    <form method="post" action={adminPaths.peers} aria-busy={busy} className={className} onSubmit={submit}>
      {children}
      {error && (
        <Notice tone="danger" role="alert" className="peers-error">
          {t('modlog', errorKey(error))}
        </Notice>
      )}
    </form>
  );
}

/** The peer's state as badges: its media always, then paused, blocked and dormant when they hold. */
function PeerBadges({ peer }: { peer: PeerRow }) {
  const { t } = useTranslate();
  return (
    <>
      <Badge tone={peer.media === 'approved' ? 'success' : 'warning'} data-testid="peer-media">
        {t('peers', `media.${peer.media}`)}
      </Badge>
      {peer.inboxPaused && <Badge tone="warning">{t('peers', 'state.paused')}</Badge>}
      {peer.blocked && <Badge tone="danger">{t('peers', 'state.blocked')}</Badge>}
      {peer.dormant && <Badge tone="neutral">{t('peers', 'state.dormant')}</Badge>}
    </>
  );
}

/** The peer's state: its badges, then the reason. */
function PeerState({ peer }: { peer: PeerRow }) {
  return (
    <span className="peers-state">
      <PeerBadges peer={peer} />
      {peer.reason && (
        <Text size="sm" color="muted">
          {peer.reason}
        </Text>
      )}
    </span>
  );
}

/** The chosen peer's controls: a reason that goes with whichever button is pressed, and one button per change. */
function PeerControls({ peer }: { peer: PeerRow }) {
  const { t } = useTranslate();
  return (
    <Card.Root variant="outlined" padding="sm" className="peers-controls" id="peer-controls" data-testid="peer-controls">
      <Card.Header>
        <Text as="h2" variant="title" size="sm">
          {rich(t('peers', 'controlsFor'), { host: <BidiText text={peer.domain} /> })}
        </Text>
      </Card.Header>
      <Card.Body>
        <PeerState peer={peer} />
        <PeerForm className="peers-form">
          {/* Enter in the reason box presses nothing: the first button here would be Quarantine media (Approve media once quarantined). */}
          <NoEnterSubmit />
          <input type="hidden" name="domain" value={peer.domain} />
          <TextField name="reason" label={t('peers', 'reason')} maxLength={10000} />
          <div className="peers-buttons">
            {peer.media === 'approved' ? (
              <Button type="submit" name="intent" value="quarantine" variant="neutral" size="sm">
                {t('peers', 'quarantine')}
              </Button>
            ) : (
              <Button type="submit" name="intent" value="approve" variant="neutral" size="sm">
                {t('peers', 'approve')}
              </Button>
            )}
            <Button type="submit" name="intent" value={peer.inboxPaused ? 'resume' : 'pause'} variant="neutral" size="sm">
              {t('peers', peer.inboxPaused ? 'resume' : 'pause')}
            </Button>
            <Button type="submit" name="intent" value={peer.blocked ? 'unblock' : 'block'} variant="neutral" size="sm">
              {t('peers', peer.blocked ? 'unblock' : 'block')}
            </Button>
          </div>
        </PeerForm>
      </Card.Body>
    </Card.Root>
  );
}

function Peers() {
  const { t, locale } = useTranslate();
  const data = Route.useLoaderData();
  const { error, peer: chosen } = Route.useSearch();
  const date = useDate();
  useRouteHydrated();
  if (data.access !== 'ok')
    return (
      <AdminPage title={t('peers', 'title')} className="peers-page">
        <Denial
          access={data.access}
          copy={{
            needsTwoFactor: t('peers', 'needsTwoFactor'),
            securityLink: t('peers', 'securityLink'),
            notAdmin: t('peers', 'notAdmin'),
          }}
        />
      </AdminPage>
    );
  const selected = chosen ? data.peers.find((peer) => peer.domain === chosen) : undefined;
  return (
    <AdminPage title={t('peers', 'title')} className="peers-page">
      <Text as="p" color="muted">
        {t('peers', 'intro')}
      </Text>
      <PeerForm initialError={error} className="peers-add">
        <TextField name="domain" label={t('peers', 'blockHost')} placeholder={t('peers', 'hostPlaceholder')} required />
        <TextField name="reason" label={t('peers', 'reason')} maxLength={10000} />
        <Button type="submit" name="intent" value="block" variant="primary">
          {t('peers', 'block')}
        </Button>
      </PeerForm>
      {data.peers.length === 0 ? (
        <EmptyState title={t('peers', 'empty')} />
      ) : (
        <AdminRows label={t('peers', 'title')} className="peers-list">
          {data.peers.map((peer) => (
            <AdminRow
              key={peer.instanceId}
              title={<BidiText text={peer.domain} />}
              full={peer.domain}
              status={<PeerBadges peer={peer} />}
              details={[
                peer.software ? <BidiText key="software" text={peer.software} /> : t('peers', 'unknownSoftware'),
                translatePlural(locale, 'peers', 'people', peer.people),
                peer.lastHeardAt ? t('peers', 'heard', { date: date(peer.lastHeardAt) }) : t('peers', 'neverHeard'),
              ]}
              end={
                <Link
                  href={`${adminPaths.peers}?${new URLSearchParams({ peer: peer.domain })}#peer-controls`}
                  aria-label={t('peers', 'controlsFor', { host: peer.domain })}
                  className="peers-controls-link"
                >
                  {t('peers', 'controls')}
                </Link>
              }
            >
              {peer.reason && (
                <Text as="p" size="sm">
                  {peer.reason}
                </Text>
              )}
            </AdminRow>
          ))}
        </AdminRows>
      )}
      {selected && <PeerControls key={selected.domain} peer={selected} />}
      {chosen && !selected && (
        <Notice tone="warning" role="alert" data-testid="peer-missing">
          {t('peers', 'controlsMissing', { host: chosen })}
        </Notice>
      )}
      <Text as="p" color="muted">
        {t('peers', 'trusted', { hosts: data.trusted.length > 0 ? data.trusted.join(', ') : t('peers', 'none') })}{' '}
        <Link href={adminPaths.settings}>{t('peers', 'settingsLink')}</Link>
      </Text>
    </AdminPage>
  );
}
