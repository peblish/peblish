import { Avatar } from '@peblish/ui/components/avatar';
import { Badge } from '@peblish/ui/components/badge';
import { Button } from '@peblish/ui/components/button';
import { Dialog } from '@peblish/ui/components/dialog';
import { BidiText, Handle, neutraliseBidi } from '@peblish/ui/components/handle';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { TextField } from '@peblish/ui/components/text-field';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import { useRouter } from '@tanstack/react-router';
import { useId, useState, type FormEvent } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import type { MessageKey } from '../../../i18n/translate.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { communityPath, moderatorsPath, userPath } from '../../../shell/paths.ts';
import { PageHeader } from '../../../shell/view-header.tsx';
import { HiddenFields } from '../../modlog/-ui/panels.tsx';
import { placeholders, withNames } from '../../modlog/-ui/rich.tsx';
import { errorKey } from '../-errors.ts';
import type { ModeratorRow, ModeratorsData } from '../-moderators-load.ts';

// The Moderators page (mock C, Andrew's pick 2026-12-12): Add above the list for an owner or a site admin, the
// list with Remove on each row they may change, and the list alone for a plain moderator. Both forms post to the
// page (c/-moderators-post.ts). Without scripts Add is a plain form and Remove a link to this page with the row's
// confirmation open (?remove=<id>); hydrated, both post by fetch, Remove asks in a dialog first, and the
// button shows it is pending for a second at least.

type Search = { error?: string; person?: string; added?: string; removed?: string; remove?: string };
type Done = { kind: 'added' | 'removed'; handle: string };
type Answer = { ok?: boolean; done?: Done; error?: string };

/** How long a submit button shows it is pending at least, from the press: a quicker answer would only flicker it. */
const MIN_PENDING_MS = 1000;

/** The refusals this page has words for, each `error.<code>` in communities.json; anything else is the generic one. */
const refusals = new Set([
  'auth.required',
  'auth.site_banned',
  'community.banned',
  'community.deleted',
  'community.not_local',
  'community.owner_change_unavailable',
  'community.owner_required',
  'community.removed',
  'community.role_unchanged',
  'mod.moderator_required',
  'person.not_found',
  'target.banned',
  'target.deleted',
  'target.not_found',
  'target.protected',
]);
const refusalKey = (code: string): MessageKey<'communities'> =>
  refusals.has(code) ? (`error.${code}` as MessageKey<'communities'>) : 'error.generic';

/** Posts a form to the page by fetch, its answer held back until MIN_PENDING_MS has passed since the press. */
async function send(action: string, body: URLSearchParams): Promise<Answer> {
  const started = Date.now();
  let answer: Answer;
  try {
    const response = await fetch(action, { method: 'POST', body, headers: { accept: 'application/json' } });
    answer = (await response.json()) as Answer;
  } catch {
    answer = { error: 'generic' };
  }
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_PENDING_MS - (Date.now() - started))));
  return answer;
}

const formBody = (form: HTMLFormElement) => {
  const body = new URLSearchParams();
  for (const [name, value] of new FormData(form)) if (typeof value === 'string') body.append(name, value);
  return body;
};

export function ModeratorsPage({ data, search, back }: { data: ModeratorsData; search: Search; back: string }) {
  const { t } = useTranslate();
  useRouteHydrated();
  if (data.status !== 'ok')
    return (
      <main className="cm-form cm-refused" data-state="refused">
        <PageHeader title={t('communities', 'form.refused')} />
        <Notice tone="danger" role="alert" action={<Link href={communityPath({ handle: back })}>{t('communities', 'form.back')}</Link>}>
          {t('communities', errorKey(data.status === 'refused' ? data.reason : 'target.not_found'))}
        </Notice>
      </main>
    );
  // Keyed by the community, so the router reusing this component for another one starts afresh.
  return <Moderators key={data.handle} data={data} search={search} />;
}

function Moderators({ data, search }: { data: Extract<ModeratorsData, { status: 'ok' }>; search: Search }) {
  const { t } = useTranslate();
  const router = useRouter();
  const page = moderatorsPath(data.handle);
  const community = `!${data.handle}`;
  // A refusal with a typed handle is Add's; one without is a removal's.
  const [addError, setAddError] = useState(search.person !== undefined ? search.error : undefined);
  const [pageError, setPageError] = useState(search.person === undefined ? search.error : undefined);
  const [done, setDone] = useState<Done | null>(data.done);
  const [removing, setRemoving] = useState<ModeratorRow | null>(null);

  /** After a change: what happened, and the list as it is now, at the page's own address (no stale query). */
  async function settle(next: Done) {
    setDone(next);
    setAddError(undefined);
    setPageError(undefined);
    await router.navigate({ href: page, replace: true, resetScroll: false });
    await router.invalidate();
  }

  return (
    <main className="cm-form cm-modpage" data-state="moderators">
      <PageHeader title={t('communities', 'mods.title')} />
      <Text as="p" color="muted" className="cm-form-head">
        <Link href={communityPath({ handle: data.handle })} className="pb-link-muted">
          <Handle prefix="!" handle={data.handle} />
        </Link>
      </Text>
      <div className="cm-modpage__body">
        {done && (
          <Notice tone="success" role="status">
            {withNames(t('communities', done.kind === 'added' ? 'mods.added' : 'mods.removed', placeholders({ person: '', community })), {
              person: `@${done.handle}`,
              community,
            })}
          </Notice>
        )}
        {pageError && (
          <Notice tone="danger" role="alert">
            {t('communities', refusalKey(pageError))}
          </Notice>
        )}
        {data.canManage ? (
          <AddForm
            page={page}
            community={community}
            typed={search.person}
            error={addError}
            onError={setAddError}
            onDone={(next) => void settle(next)}
          />
        ) : (
          <Text as="p" size="sm" color="muted">
            {t('communities', 'error.community.owner_required')}
          </Text>
        )}
        <ul className="cm-modlist" aria-label={t('communities', 'mods.list', { community })}>
          {data.moderators.map((row) => (
            <ModeratorItem key={row.id} row={row} page={page} confirming={search.remove === row.id} onRemove={setRemoving} />
          ))}
        </ul>
      </div>
      <RemoveDialog
        row={removing}
        page={page}
        community={community}
        onClose={() => setRemoving(null)}
        onDone={(next) => {
          setRemoving(null);
          void settle(next);
        }}
      />
    </main>
  );
}

/** The handle field with Add on its line: a plain form without scripts, a fetch once hydrated. */
function AddForm({
  page,
  community,
  typed,
  error,
  onError,
  onDone,
}: {
  page: string;
  community: string;
  typed: string | undefined;
  error: string | undefined;
  onError: (code: string | undefined) => void;
  onDone: (done: Done) => void;
}) {
  const { t } = useTranslate();
  const [busy, setBusy] = useState(false);
  // A success starts the field afresh.
  const [round, setRound] = useState(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const answer = await send(page, formBody(event.currentTarget));
    setBusy(false);
    if (answer.ok && answer.done) {
      setRound((count) => count + 1);
      onDone(answer.done);
    } else onError(answer.error ?? 'generic');
  }

  return (
    <form method="post" action={page} className="cm-modadd" aria-busy={busy} onSubmit={(event) => void submit(event)}>
      <HiddenFields fields={{ intent: 'add' }} />
      <TextField
        key={round}
        label={t('communities', 'mods.add.label')}
        name="person"
        placeholder={t('communities', 'mods.add.placeholder')}
        description={
          <>
            {t('communities', 'mods.add.hint')} {withNames(t('communities', 'mods.add.what', placeholders({ community })), { community })}
          </>
        }
        defaultValue={round === 0 ? typed : undefined}
        autoCapitalize="none"
        spellCheck={false}
        maxLength={400}
        required
        invalid={error !== undefined}
        errorMessage={error !== undefined ? t('communities', refusalKey(error)) : undefined}
        onChange={() => onError(undefined)}
      />
      <Button type="submit" variant="primary" pending={busy}>
        {t('communities', 'mods.add.submit')}
      </Button>
    </form>
  );
}

/** One moderator: who, Owner and You, since when, and Remove where the viewer may (a link to the confirmation until the page has hydrated). */
function ModeratorItem({
  row,
  page,
  confirming,
  onRemove,
}: {
  row: ModeratorRow;
  page: string;
  confirming: boolean;
  onRemove: (row: ModeratorRow) => void;
}) {
  const { t } = useTranslate();
  const hydrated = useHydrated();
  const person = `@${row.handle}`;
  // An accessible name is plain text: the handle with its directional controls removed.
  const label = t('communities', 'mods.remove.label', { person: neutraliseBidi(person, '') });
  return (
    <li className="cm-modrow" id={`mod-${row.id}`} data-testid="moderator-row">
      <Link href={userPath({ handle: row.handle })} className="cm-modrow__who pb-link-quiet">
        <Avatar.Root size="sm" aria-hidden="true">
          <Avatar.Fallback>{row.initial}</Avatar.Fallback>
        </Avatar.Root>
        <Text size="sm">
          <Handle prefix="@" handle={row.handle} />
        </Text>
      </Link>
      <span className="cm-modrow__badges">
        {row.owner && <Badge tone="neutral">{t('communities', 'mods.owner')}</Badge>}
        {row.you && <Badge kind="you">{t('communities', 'mods.you')}</Badge>}
      </span>
      <Text size="xs" color="muted" className="cm-modrow__note">
        {row.note}
      </Text>
      <span className="cm-modrow__act">
        {row.removable &&
          !confirming &&
          (hydrated ? (
            <Button size="sm" variant="ghost" aria-haspopup="dialog" aria-label={label} onActivate={() => onRemove(row)}>
              {t('communities', 'mods.remove')}
            </Button>
          ) : (
            <Link href={`${page}?remove=${row.id}#mod-${row.id}`} aria-label={label}>
              {t('communities', 'mods.remove')}
            </Link>
          ))}
      </span>
      {row.removable && confirming && (
        <form method="post" action={page} className="cm-modrow__confirm" aria-label={label}>
          <HiddenFields fields={{ intent: 'remove', person: row.id }} />
          <Text as="p" size="sm">
            {withNames(t('communities', 'mods.remove.confirm', placeholders({ person })), { person })}
          </Text>
          <span className="cm-modrow__confirm-actions">
            <Button type="submit" variant="primary" size="sm">
              {t('communities', 'mods.remove')}
            </Button>
            <Link href={page}>{t('communities', 'mods.cancel')}</Link>
          </span>
        </form>
      )}
    </li>
  );
}

/** Remove's question, once hydrated: the dialog's form posts by fetch; Cancel, Escape or a success closes it. */
function RemoveDialog({
  row,
  page,
  community,
  onClose,
  onDone,
}: {
  row: ModeratorRow | null;
  page: string;
  community: string;
  onClose: () => void;
  onDone: (done: Done) => void;
}) {
  const { t } = useTranslate();
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  // The row as it was when opened, kept while the dialog closes.
  const [shown, setShown] = useState<ModeratorRow | null>(row);
  if (row && row !== shown) setShown(row);
  const person = shown ? `@${shown.handle}` : '';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const answer = await send(page, formBody(event.currentTarget));
    setBusy(false);
    if (answer.ok && answer.done) {
      setError(undefined);
      onDone(answer.done);
    } else setError(answer.error ?? 'generic');
  }
  const change = (open: boolean) => {
    if (open || busy) return;
    setError(undefined);
    onClose();
  };

  return (
    <Dialog
      title={<BidiText text={t('communities', 'mods.remove.title', { person })} />}
      open={row !== null}
      onOpenChange={change}
      actions={
        <>
          <Button variant="neutral" disabled={busy} onActivate={() => change(false)}>
            {t('communities', 'mods.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" pending={busy}>
            {t('communities', 'mods.remove')}
          </Button>
        </>
      }
    >
      <form id={formId} method="post" action={page} className="cm-modremove" aria-busy={busy} onSubmit={(event) => void submit(event)}>
        <HiddenFields fields={{ intent: 'remove', person: shown?.id ?? '' }} />
        <Text as="p" size="sm" color="muted">
          {withNames(t('communities', 'mods.remove.note', placeholders({ person, community })), { person, community })}
        </Text>
        {error && (
          <Notice tone="danger" role="alert">
            {t('communities', refusalKey(error))}
          </Notice>
        )}
      </form>
    </Dialog>
  );
}
