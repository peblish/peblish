import { NameCardsContext, type NameCardControl, type NameCards, type NameCardTarget } from '@peblish/ui/components/name-card';
import { NameCardMessage, NameCardSkeleton } from '@peblish/ui/components/name-card-skeleton';
import { neutraliseBidi } from '@peblish/ui/components/handle';
import { getRouteApi } from '@tanstack/react-router';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslate } from '../../i18n/use-translate.ts';
import type { ReportRequest } from './card-host.tsx';

// The hover cards of a page's names (feed rows, comment heads): the page wraps the part that shows them
// in NameCardsProvider. A card's content, its summary's fetch and its actions load when a card first
// opens (card-host.tsx); until then the page carries this, the skeleton and the words of the names.
// A report started from a card opens its dialog here, outside the card, which has closed by then.

const root = getRouteApi('__root__');

// The card's code, loaded by hand rather than with React.lazy: a chunk that fails to load (a tab left
// open across a deploy) says so in the card, with Try again, instead of throwing to the page.
type HostModule = typeof import('./card-host.tsx');
let host: HostModule | null = null;
let loading: Promise<HostModule> | null = null;
function loadHost(): Promise<HostModule> {
  loading ??= import('./card-host.tsx').then(
    (module) => (host = module),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Who is looking, where a card's Report goes, and the page's community, for the rows that do not name theirs. */
const Page = createContext<{ viewer: string | null; report: (request: ReportRequest) => void; community: string | null }>({
  viewer: null,
  report: () => undefined,
  community: null,
});

/** An open card's content: the skeleton while its code loads, then the host. */
function Card({ target, control }: { target: NameCardTarget; control: NameCardControl }) {
  const { t } = useTranslate();
  const { viewer, report, community } = use(Page);
  const [module, setModule] = useState(host);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (module) return;
    let live = true;
    loadHost().then(
      (loaded) => live && setModule(loaded),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [module, attempt]);
  if (failed)
    return (
      <NameCardMessage
        text={t('cards', 'failed')}
        retry={{
          label: t('cards', 'retry'),
          onRetry: () => {
            setFailed(false);
            setAttempt((count) => count + 1);
          },
        }}
      />
    );
  if (!module) {
    const label = target.kind === 'community' ? t('communities', 'page.loading') : t('cards', 'loading.person');
    return <NameCardSkeleton kind={target.kind} label={label} actions={viewer !== null} />;
  }
  const Host = module.default;
  const placed = target.kind === 'person' && !target.community && community ? { ...target, community } : target;
  return <Host target={placed} control={control} viewer={viewer} onReport={report} />;
}

/**
 * The cards of the names inside. `community` is the page's own (a post's), for names whose row does not
 * say which community it is in (a comment's author): a person's summary is kept per community.
 */
export function NameCardsProvider({ community = null, children }: { community?: string | null; children: ReactNode }) {
  const { t, locale } = useTranslate();
  const { session } = root.useLoaderData();
  const viewer = session?.actorId ?? null;
  const [report, setReport] = useState<ReportRequest | null>(null);
  const cards = useMemo<NameCards>(
    () => ({
      label: (target: NameCardTarget) =>
        t('cards', target.kind === 'community' ? 'about.community' : 'about.person', { handle: neutraliseBidi(target.handle) }),
      Card,
    }),
    // `t` is new each render but depends on the locale alone.
    // oxlint-disable-next-line react/exhaustive-deps
    [locale],
  );
  const page = useMemo(() => ({ viewer, report: setReport, community }), [viewer, community]);
  // A report is asked for from a card's menu, so the card's code is in by then.
  const ReportHost = host?.ReportHost;
  return (
    <Page value={page}>
      <NameCardsContext value={cards}>
        {children}
        {report && ReportHost && <ReportHost request={report} />}
      </NameCardsContext>
    </Page>
  );
}
