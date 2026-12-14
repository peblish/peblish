import type { CommunityCard, PersonCard } from '@peblish/schema/cards';
import type { NameCardControl, NameCardTarget } from '@peblish/ui/components/name-card';
import { CommunityCardBody, NameCardMenu, PersonCardBody } from '@peblish/ui/components/name-card-body';
import { NameCardMessage, NameCardSkeleton } from '@peblish/ui/components/name-card-skeleton';
import { JoinButton } from '@peblish/ui/components/join-button';
import { compactAge } from '@peblish/ui/components/time';
import { neutraliseBidi } from '@peblish/ui/components/handle';
import { absoluteUrl, copyLink } from '@peblish/ui/components/share-link.ts';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { type } from 'arktype';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { useTranslate } from '../../i18n/use-translate.ts';
import { errorKey as joinErrorKey } from '../c/-errors.ts';
import { dateText } from '../c/-format.ts';
import { preloadReportDialog, useReportDialog } from '../report/-ui/report-control.tsx';
import { blockError } from '../settings/blocks/-ui/errors.ts';
import { sendBlock } from '../settings/blocks/-ui/block-form.tsx';
import { banHref } from './ban-href.ts';
import { loadCommunityCard, loadPersonCard } from './load.ts';

// An open hover card's content (name-cards.tsx loads this when a card first opens): the summary,
// fetched when the card opens and kept for the visit, and the card's actions, which are the pages'
// own: Join posts the community page's form, Report opens the report dialog, Block posts the blocks
// form and reloads the page's data as a Block on a page does, Copy link copies the page's address,
// and Ban leads to the ban form the post page draws for a moderator.

/** A report asked for from a card: NameCardsProvider opens its dialog outside the card. `at` tells two asks apart. */
export type ReportRequest = { target: { kind: 'actor'; id: string }; back: string; at: number };

/**
 * The summaries of one visit, by viewer, kind and handle (and a person's community): a card opened again
 * shows its summary at once, and two cards for one name opening together make one request. A failed
 * request is forgotten, so Retry asks again.
 */
function createCache<T>() {
  const settled = new Map<string, { value: T }>();
  const flying = new Map<string, Promise<T>>();
  return {
    peek: (key: string) => settled.get(key) ?? null,
    get(key: string, load: () => Promise<T>, fresh = false): Promise<T> {
      const hit = !fresh && flying.get(key);
      if (hit) return hit;
      const asked = load().then(
        (value) => {
          settled.set(key, { value });
          return value;
        },
        (error: unknown) => {
          if (flying.get(key) === asked) flying.delete(key);
          throw error;
        },
      );
      flying.set(key, asked);
      return asked;
    },
    /** Forgets every summary whose key starts with `prefix` (a blocked name's, after the Block). */
    forget(prefix: string) {
      for (const key of settled.keys()) if (key.startsWith(prefix)) settled.delete(key);
      for (const key of flying.keys()) if (key.startsWith(prefix)) flying.delete(key);
    },
  };
}

const communities = createCache<CommunityCard | null>();
const people = createCache<PersonCard | null>();

type Summary<T> = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; card: T };

/** A summary for the open card: from the visit's cache, or fetched now. */
function useSummary<T>(cache: ReturnType<typeof createCache<T>>, key: string, load: () => Promise<T>) {
  const known = cache.peek(key);
  const [summary, setSummary] = useState<Summary<T>>(known ? { status: 'ready', card: known.value } : { status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const read = useEffectEvent(load);
  useEffect(() => {
    let live = true;
    cache.get(key, read).then(
      (card) => live && setSummary({ status: 'ready', card }),
      () => live && setSummary({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [cache, key, attempt]);
  return {
    summary,
    retry: () => {
      setSummary({ status: 'loading' });
      setAttempt((count) => count + 1);
    },
    /** Reads the summary again (after Join), keeping the one shown until the new one is in. */
    refresh: () => cache.get(key, load, true).then((card) => setSummary({ status: 'ready', card })),
  };
}

// A person's summary depends on the row's community (Ban), not on the row itself: one person on several
// rows of a community is one request. The server still finds the community from the post it is sent.
const keyOf = (viewer: string | null, target: NameCardTarget) =>
  [viewer ?? '', target.kind, target.handle, ...(target.kind === 'person' ? [target.community ?? target.post ?? ''] : [])].join('|');

/** A status line that clears itself after a few seconds, as the feed rows' does. */
function useStatus(): [string, (message: string) => void] {
  const [status, setStatus] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [
    status,
    (message: string) => {
      clearTimeout(timer.current);
      setStatus(message);
      timer.current = setTimeout(() => setStatus(''), 5000);
    },
  ];
}

/** Shared by both cards: the menu's words, Copy link and Block. */
function useCardActions(
  control: NameCardControl,
  viewer: string | null,
  kind: 'community' | 'person',
  onReport: (request: ReportRequest) => void,
) {
  const { t } = useTranslate();
  const router = useRouter();
  const back = useRouterState({ select: (state) => state.location.href });
  const [status, say] = useStatus();
  // A signed-in card has the menu with Report in it: its dialog's code loads now, so the dialog opens as Report is chosen.
  useEffect(() => {
    if (viewer) preloadReportDialog();
  }, [viewer]);
  const copy = async (href: string) => say(t('feeds', (await copyLink(absoluteUrl(href))) === 'copied' ? 'row.copied' : 'row.copyFailed'));
  const block = async (id: string, handle: string) => {
    const tab = kind === 'person' ? 'people' : 'communities';
    try {
      const answer = await sendBlock({ intent: 'add', kind, target: id, back });
      if ('error' in answer) {
        const message = blockError(answer.error, tab, handle);
        return say(message ? t('blocks', message.key, message.params) : t('blocks', 'error.generic'));
      }
    } catch {
      const message = blockError('network', tab, handle);
      return say(message ? t('blocks', message.key, message.params) : t('blocks', 'error.generic'));
    }
    // As a Block on a page: the card closes and the page's data loads again, without what was blocked.
    communities.forget(`${viewer ?? ''}|`);
    people.forget(`${viewer ?? ''}|`);
    control.close();
    await router.invalidate();
  };
  // The report dialog is modal and opens outside the card, which closes first.
  const report = (id: string) => {
    control.close();
    onReport({ target: { kind: 'actor', id }, back, at: Date.now() });
  };
  const labels = {
    more: t('comments', 'action.more'),
    list: t('cards', kind === 'community' ? 'menu.community' : 'menu.person'),
    copy: t('feeds', 'row.copy'),
    report: t('reports', 'form.open'),
    block: t('blocks', kind === 'community' ? 'action.community' : 'action.person'),
    modTools: t('communities', 'mod.tools'),
  };
  return { status, say, copy, block, report, labels, back };
}

function Message({ summary, retry }: { summary: { status: 'failed' } | { status: 'ready'; card: null }; retry: () => void }) {
  const { t } = useTranslate();
  return summary.status === 'failed' ? (
    <NameCardMessage text={t('cards', 'failed')} retry={{ label: t('cards', 'retry'), onRetry: retry }} />
  ) : (
    <NameCardMessage text={t('cards', 'unavailable')} />
  );
}

const JoinAnswer = type({ 'ok?': 'boolean', 'error?': 'string' });

/** The minimum time a Join shows it is busy, so a quick answer does not flicker. */
const MIN_PENDING_MS = 1000;

/** Join, Joined or Pending: the community page's form and its answer, then the card's summary again. */
function Join({ card, refresh, say }: { card: CommunityCard; refresh: () => Promise<void>; say: (message: string) => void }) {
  const { t } = useTranslate();
  const [busy, setBusy] = useState(false);
  const state = card.follow === 'accepted' ? 'joined' : card.follow === 'pending' ? 'pending' : 'none';
  const intent = state === 'none' ? 'follow' : 'unfollow';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const shown = new Promise((resolve) => setTimeout(resolve, MIN_PENDING_MS));
    try {
      const response = await fetch(card.href, {
        method: 'POST',
        body: new URLSearchParams({ intent }),
        headers: { accept: 'application/json' },
      });
      const answer = JoinAnswer(await response.json());
      const refused = answer instanceof type.errors ? 'generic' : answer.ok ? null : (answer.error ?? 'generic');
      if (refused) say(t('communities', joinErrorKey(refused)));
      // The card reads its summary again. The page's data is left alone: reloading it would draw the
      // feed again, card and all; the sidebar's communities catch up at the next navigation.
      await refresh();
    } catch {
      say(t('communities', joinErrorKey('generic')));
    } finally {
      await shown;
      setBusy(false);
    }
  }
  return (
    <form method="post" action={card.href} onSubmit={(event) => void submit(event)} aria-busy={busy}>
      <input type="hidden" name="intent" value={intent} />
      <JoinButton
        state={state}
        size="sm"
        busy={busy}
        labels={{
          join: t('communities', 'page.join'),
          joined: t('communities', 'page.joined'),
          leave: t('communities', 'page.leave'),
          pending: t('communities', 'page.pending'),
          cancel: t('communities', 'page.cancelPending'),
        }}
      />
    </form>
  );
}

function CommunityHost({
  target,
  control,
  viewer,
  onReport,
}: {
  target: NameCardTarget;
  control: NameCardControl;
  viewer: string | null;
  onReport: (request: ReportRequest) => void;
}) {
  const { t, locale } = useTranslate();
  // The clock the copy's age is told against, read once as the card opens.
  const [now] = useState(() => new Date());
  const { summary, retry, refresh } = useSummary(communities, keyOf(viewer, target), () =>
    loadCommunityCard({ data: { handle: target.handle } }),
  );
  const { status, say, copy, block, report, labels, back } = useCardActions(control, viewer, 'community', onReport);
  if (summary.status === 'loading')
    return <NameCardSkeleton kind="community" label={t('communities', 'page.loading')} actions={viewer !== null} />;
  if (summary.status === 'failed' || summary.card === null)
    return <Message summary={summary.status === 'failed' ? summary : { status: 'ready', card: null }} retry={retry} />;
  const card = summary.card;
  const count = new Intl.NumberFormat(locale);
  const remote = card.home;
  return (
    <CommunityCardBody
      card={card}
      labels={{
        subscribers: t('communities', remote ? 'page.stat.subscribersHere' : 'page.stat.subscribers'),
        posts: t('communities', remote ? 'page.stat.postsHeld' : 'page.stat.posts'),
        created: t('communities', 'page.stat.created'),
        moderators: t('communities', 'page.moderators'),
        signIn: t('directory', 'directory.row.signIn'),
      }}
      facts={{ subscribers: count.format(card.subscribers), posts: count.format(card.posts), created: dateText(locale, card.createdAt) }}
      note={
        remote &&
        (remote.refreshedAt
          ? t('directory', 'directory.row.remote', {
              host: neutraliseBidi(remote.host),
              time: compactAge(remote.refreshedAt, now, locale),
            })
          : t('directory', 'directory.row.remoteCopy', { host: neutraliseBidi(remote.host) }))
      }
      join={viewer && !card.banned && <Join key="join" card={card} refresh={refresh} say={say} />}
      menu={
        viewer && (
          <NameCardMenu
            key="menu"
            kind="community"
            labels={labels}
            onCopy={() => void copy(card.href)}
            onReport={() => report(card.id)}
            onBlock={() => void block(card.id, card.handle)}
          />
        )
      }
      signInHref={viewer ? undefined : `/auth/sign-in?${new URLSearchParams({ redirect: back })}`}
      status={status || (card.banned ? t('communities', 'error.community.banned') : '')}
    />
  );
}

function PersonHost({
  target,
  control,
  viewer,
  onReport,
}: {
  target: Extract<NameCardTarget, { kind: 'person' }>;
  control: NameCardControl;
  viewer: string | null;
  onReport: (request: ReportRequest) => void;
}) {
  const { t, locale } = useTranslate();
  const router = useRouter();
  const [now] = useState(() => new Date());
  const { summary, retry } = useSummary(people, keyOf(viewer, target), () =>
    loadPersonCard({
      data: { handle: target.handle, ...(target.post && { post: target.post }), ...(target.comment && { comment: target.comment }) },
    }),
  );
  const { status, copy, block, report, labels } = useCardActions(control, viewer, 'person', onReport);
  if (summary.status === 'loading') return <NameCardSkeleton label={t('cards', 'loading.person')} actions={viewer !== null} />;
  if (summary.status === 'failed' || summary.card === null)
    return <Message summary={summary.status === 'failed' ? summary : { status: 'ready', card: null }} retry={retry} />;
  const card = summary.card;
  const count = new Intl.NumberFormat(locale);
  const ban =
    card.ban && target.post
      ? { community: card.ban.community, href: banHref({ post: target.post, comment: target.comment }, card.id) }
      : null;
  return (
    <PersonCardBody
      card={card}
      labels={{
        moderator: t('profiles', 'badge.moderator'),
        joined: t('profiles', 'card.joined'),
        posts: t('profiles', 'card.posts'),
        comments: t('profiles', 'card.comments'),
        home: t('profiles', 'card.home'),
      }}
      facts={{ joined: dateText(locale, card.joinedAt), posts: count.format(card.posts), comments: count.format(card.comments) }}
      moderator={target.moderator}
      home={
        card.home &&
        (card.home.refreshedAt
          ? t('profiles', 'card.homeValue', {
              host: neutraliseBidi(card.home.host),
              age: compactAge(card.home.refreshedAt, now, locale),
            })
          : t('profiles', 'card.homeNever', { host: neutraliseBidi(card.home.host) }))
      }
      note={card.home && t('cards', 'counts.note')}
      menu={
        viewer && (
          <NameCardMenu
            key="menu"
            kind="person"
            labels={labels}
            onCopy={() => void copy(card.href)}
            onReport={card.self ? undefined : () => report(card.id)}
            onBlock={card.self ? undefined : () => void block(card.id, card.handle)}
            ban={
              ban && {
                label: t('modlog', 'panel.ban.community', { community: `!${neutraliseBidi(ban.community)}` }),
                onBan: () => void router.navigate({ href: ban.href }),
              }
            }
          />
        )
      }
      status={status}
    />
  );
}

export default function CardHost(props: {
  target: NameCardTarget;
  control: NameCardControl;
  viewer: string | null;
  onReport: (request: ReportRequest) => void;
}) {
  const { target } = props;
  return target.kind === 'community' ? <CommunityHost {...props} /> : <PersonHost {...props} target={target} />;
}

/** The report dialog a card asked for, mounted by NameCardsProvider outside the card, which has closed by then. */
export function ReportHost({ request }: { request: ReportRequest }) {
  const report = useReportDialog();
  const { show } = report;
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(() => void show(request.target, request.back), [request.at]);
  return report.dialog;
}
