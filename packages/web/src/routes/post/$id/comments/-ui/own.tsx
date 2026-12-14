import { Button } from '@peblish/ui/components/button';
import { ButtonLink } from '@peblish/ui/components/button-link';
import type { CommentMenuSection } from '@peblish/ui/components/comment-thread';
import { Dialog } from '@peblish/ui/components/dialog';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { TextAreaField } from '@peblish/ui/components/text-area';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import type { CommentView } from '@peblish/schema/views';
import { useRouter } from '@tanstack/react-router';
import { type } from 'arktype';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslate } from '../../../../../i18n/use-translate.ts';
import { MIN_PENDING_MS } from '../../../-ui/follow-thread.tsx';
import type { ThreadData } from '../-thread.ts';
import { asCommentError, errorKey, type CommentError } from './errors.ts';

// The author's own Edit, Delete and Restore in the thread (items 13 and 18, mock A). Edit and Delete sit in the
// comment's More actions menu under "Your comment": Edit opens the field in the row, in place of the text, and
// Delete asks in a Dialog. A deleted comment of theirs has Restore on its row. Each is a plain form post to
// /post/<id>/comments (intent edit, delete or restore, the comment in the address), so without scripts the row
// has Edit and Delete as links instead: ?edit=<id> renders the field open, ?delete=<id> the question in the row.
// Once hydrated the forms post by fetch, the buttons pending for at least MIN_PENDING_MS, and what happened is
// said politely. While the field is open the docked reply bar steps aside (comments.css).

const Answer = type({ 'ok?': 'boolean', 'error?': 'string' });

/** The page's address with `edit` or `delete` set to `id`, or neither, keeping the sort and page; at the comment. */
export function ownHref(here: string, search: { sort: string; after: string | null }, set: { edit?: string; delete?: string }, id: string) {
  const params = new URLSearchParams({ sort: search.sort, ...(search.after && { after: search.after }), ...set });
  return `${here}?${params}#comment-${id}`;
}

/** Answers no sooner than MIN_PENDING_MS after it started, so a quick save does not flicker the spinner. */
async function held<T>(work: Promise<T>): Promise<T> {
  const [result] = await Promise.all([work, new Promise((resolve) => setTimeout(resolve, MIN_PENDING_MS))]);
  return result;
}

/** Posts an intent for one comment the way the forms do, read as JSON: null when done, else what to say. */
async function send(address: string, body: Record<string, string>): Promise<CommentError | null> {
  try {
    const response = await fetch(address, { method: 'POST', body: new URLSearchParams(body), headers: { accept: 'application/json' } });
    const answer = Answer(await response.json());
    if (answer instanceof type.errors) return 'generic';
    return answer.ok ? null : (asCommentError(answer.error) ?? 'generic');
  } catch {
    return 'network';
  }
}

/** The field in the row: a plain form that saves without scripts, and by fetch (`onSave`) once hydrated. Uncontrolled, so what is typed before hydration stays. */
function CommentEditor({
  id,
  action,
  bodyMd,
  saving,
  error,
  cancelHref,
  onSave,
  onCancel,
}: {
  id: string;
  action: string;
  bodyMd: string;
  saving: boolean;
  error: string | undefined;
  cancelHref: string;
  onSave: (body: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslate();
  const hydrated = useHydrated();
  function shortcut(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && event.target instanceof HTMLTextAreaElement) {
      event.preventDefault();
      event.currentTarget.requestSubmit();
    }
  }
  return (
    <form
      className="th-edit"
      method="post"
      action={action}
      aria-label={t('comments', 'own.editLabel')}
      aria-busy={saving || undefined}
      data-comment={id}
      onKeyDown={shortcut}
      onSubmit={(event) => {
        if (!hydrated) return;
        event.preventDefault();
        if (!saving) onSave(String(new FormData(event.currentTarget).get('body') ?? ''));
      }}
    >
      <TextAreaField
        label={t('comments', 'own.editLabel')}
        hideLabel
        name="body"
        rows={4}
        defaultValue={bodyMd}
        readOnly={saving}
        required
        invalid={Boolean(error)}
        errorMessage={error}
      />
      <div className="th-edit__actions">
        <Button type="submit" variant="primary" size="sm" pending={saving} showTextWhileLoading aria-busy={saving || undefined}>
          {t('comments', 'own.save')}
        </Button>
        {hydrated ? (
          <Button variant="ghost" size="sm" disabled={saving} onActivate={onCancel}>
            {t('modlog', 'panel.cancel')}
          </Button>
        ) : (
          <ButtonLink href={cancelHref} variant="ghost" size="sm">
            {t('modlog', 'panel.cancel')}
          </ButtonLink>
        )}
      </div>
    </form>
  );
}

/**
 * Everything a thread needs for the viewer's own comments: the menu's "Your comment" section (`sectionOf`), the
 * open field (`editing`, for CommentThread), what goes in a row's action row (`rowActions`: Restore, the links and
 * the question without scripts, "Saved."), and the Delete dialog and the polite status (`overlays`).
 */
export function useOwnComments({
  data,
  here,
  search,
}: {
  data: ThreadData;
  /** This page's path, for the links without scripts. */
  here: string;
  /** The `edit` and `delete` of the address: the field or the question open as the page loads. */
  search: { edit: string | null; delete: string | null };
}) {
  const { t, locale } = useTranslate();
  const router = useRouter();
  const hydrated = useHydrated();
  const { postId, own } = data;
  const focusId = data.focus?.id ?? null;
  const [editing, setEditing] = useState(search.edit);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<CommentError>();
  const [asking, setAsking] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<CommentError>();
  const [restoring, setRestoring] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; error: CommentError } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  // Where focus goes once the page shows what an action did: the field, the row's menu button or its Restore.
  const [focusNext, setFocusNext] = useState<{ id: string; target: 'field' | 'menu' | 'restore' } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Runs again when the data comes back, so a row that has only now become a tombstone is found.
  useEffect(() => {
    if (!focusNext) return;
    const selector = { field: 'textarea', menu: '.pb-comment__menu', restore: '.th-restore button' }[focusNext.target];
    const found = document.querySelector<HTMLElement>(`#comment-${CSS.escape(focusNext.id)} > .pb-comment__main ${selector}`);
    if (!found) return;
    found.focus({ preventScroll: focusNext.target !== 'field' });
    setFocusNext(null);
  }, [focusNext, data]);

  const tell = (text: string) => {
    clearTimeout(timer.current);
    setStatus(text);
    timer.current = setTimeout(() => {
      setStatus('');
      setSaved(null);
    }, 4000);
  };

  /** The form address for one comment: the comment and the page in the query, as the endpoint reads them. */
  const address = useCallback(
    (intent: 'edit' | 'delete' | 'restore', id: string) =>
      `/post/${postId}/comments?${new URLSearchParams({ intent, comment: id, ...(focusId && { focus: focusId }) })}`,
    [postId, focusId],
  );
  const plainHref = useCallback(
    (set: { edit?: string; delete?: string }, id: string) => ownHref(here, { sort: data.sort, after: data.after }, set, id),
    [here, data.sort, data.after],
  );

  /** Drops ?edit= or ?delete= from the address once the field or the question is closed, so a reload does not open it again. */
  const settle = () => {
    if (!search.edit && !search.delete) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('edit');
    url.searchParams.delete('delete');
    void router.navigate({ href: `${url.pathname}${url.search}${url.hash}`, replace: true, resetScroll: false });
  };

  const close = (id: string) => {
    setEditing(null);
    setEditError(undefined);
    setFocusNext({ id, target: 'menu' });
    settle();
  };

  async function save(id: string, body: string) {
    setSaving(true);
    setEditError(undefined);
    const error = await held(send(address('edit', id), { body }));
    if (error) {
      setEditError(error);
      setSaving(false);
      return;
    }
    await router.invalidate();
    setSaving(false);
    close(id);
    setSaved(id);
    tell(t('comments', 'own.saved'));
  }

  async function remove() {
    if (!asking || deleting) return;
    const id = asking;
    setDeleting(true);
    setDeleteError(undefined);
    const error = await held(send(address('delete', id), {}));
    if (error) {
      setDeleteError(error);
      setDeleting(false);
      return;
    }
    await router.invalidate();
    setDeleting(false);
    setAsking(null);
    if (editing === id) setEditing(null);
    setFocusNext({ id, target: 'restore' });
    tell(t('comments', 'own.deleted'));
  }

  async function restore(id: string) {
    if (restoring) return;
    setRestoring(id);
    setRowError(null);
    const error = await held(send(address('restore', id), {}));
    if (error) {
      setRowError({ id, error });
      setRestoring(null);
      return;
    }
    await router.invalidate();
    setRestoring(null);
    setFocusNext({ id, target: 'menu' });
    tell(t('comments', 'own.restored'));
  }

  const open = (id: string) => {
    setEditing(id);
    setEditError(undefined);
    setFocusNext({ id, target: 'field' });
  };
  const ask = (id: string) => {
    setDeleteError(undefined);
    setAsking(id);
  };
  // The menu's items and the rows' Restore call the latest of these, so what the rows draw keeps its identity (their memo).
  const actions = useRef({ open, ask, restore });
  actions.current = { open, ask, restore };

  const live = (comment: CommentView) => comment.mine === true && !comment.deleted && !comment.removed;

  const sectionOf = useCallback(
    (comment: CommentView): CommentMenuSection | null => {
      if (!live(comment)) return null;
      const items = [
        ...(own[comment.id] !== undefined
          ? [{ id: `edit-${comment.id}`, label: t('comments', 'own.edit'), onAction: () => actions.current.open(comment.id) }]
          : []),
        { id: `delete-${comment.id}`, label: t('comments', 'own.delete'), onAction: () => actions.current.ask(comment.id) },
      ];
      return { id: 'own', title: t('comments', 'own.group'), items };
    },
    // oxlint-disable-next-line react/exhaustive-deps
    [own, locale],
  );

  const bodyMd = editing === null ? undefined : own[editing];
  const shownError = editError && t('comments', errorKey(editError));
  const editor = useMemo(
    () =>
      editing !== null && bodyMd !== undefined
        ? {
            id: editing,
            editor: (
              <CommentEditor
                id={editing}
                action={address('edit', editing)}
                bodyMd={bodyMd}
                saving={saving}
                error={shownError}
                cancelHref={`${here}?${new URLSearchParams({ sort: data.sort, ...(data.after && { after: data.after }) })}#comment-${editing}`}
                onSave={(body) => void save(editing, body)}
                onCancel={() => close(editing)}
              />
            ),
          }
        : null,
    // The field's callbacks read this render's state; it changes only with these.
    // oxlint-disable-next-line react/exhaustive-deps
    [editing, bodyMd, saving, shownError, address, here, data.sort, data.after],
  );

  /** What the viewer's own comment adds to its action row; null on anyone else's. */
  const rowActions = useCallback(
    (comment: CommentView): ReactNode => {
      if (comment.mine !== true || comment.removed) return null;
      const error = rowError?.id === comment.id ? t('comments', errorKey(rowError.error)) : null;
      if (comment.deleted) {
        const busy = restoring === comment.id;
        return (
          <>
            <form
              className="th-restore"
              method="post"
              action={address('restore', comment.id)}
              onSubmit={(event) => {
                if (!hydrated) return;
                event.preventDefault();
                void actions.current.restore(comment.id);
              }}
            >
              <Button type="submit" variant="ghost" size="sm" pending={busy} showTextWhileLoading aria-busy={busy || undefined}>
                {t('posts', 'action.restore')}
              </Button>
            </form>
            {error && (
              <Text size="sm" color="muted" role="alert" className="pb-comment__notice">
                {error}
              </Text>
            )}
          </>
        );
      }
      // The question without scripts (?delete=): Delete a plain post, Cancel a link back.
      if (search.delete === comment.id)
        return (
          <form className="th-ask" method="post" action={address('delete', comment.id)}>
            <Text size="sm" variant="label">
              {t('comments', 'own.deleteAsk')}
            </Text>
            <Button type="submit" variant="danger" size="sm">
              {t('comments', 'own.delete')}
            </Button>
            <ButtonLink href={plainHref({}, comment.id)} variant="ghost" size="sm">
              {t('modlog', 'panel.cancel')}
            </ButtonLink>
          </form>
        );
      return (
        <>
          {/* Without scripts the menu cannot open: Edit and Delete as links, hidden while scripts run and gone once hydrated. */}
          {!hydrated && (
            <span className="th-own-fallback">
              {own[comment.id] !== undefined && (
                <ButtonLink href={plainHref({ edit: comment.id }, comment.id)} variant="ghost" size="sm">
                  {t('comments', 'own.edit')}
                </ButtonLink>
              )}
              <ButtonLink href={plainHref({ delete: comment.id }, comment.id)} variant="ghost" size="sm">
                {t('comments', 'own.delete')}
              </ButtonLink>
            </span>
          )}
          {saved === comment.id && (
            <Text size="sm" color="muted" className="pb-comment__notice" aria-hidden="true">
              {t('comments', 'own.saved')}
            </Text>
          )}
        </>
      );
    },
    // oxlint-disable-next-line react/exhaustive-deps
    [own, restoring, rowError, saved, search.delete, hydrated, address, plainHref, locale],
  );

  const overlays = (
    <>
      {asking && (
        <Dialog
          open
          onOpenChange={(next) => !next && !deleting && setAsking(null)}
          title={t('comments', 'own.deleteTitle')}
          actions={
            <>
              <Button variant="neutral" onActivate={() => setAsking(null)} disabled={deleting}>
                {t('modlog', 'panel.cancel')}
              </Button>
              <Button variant="danger" onActivate={() => void remove()} pending={deleting} aria-busy={deleting || undefined}>
                {t('comments', 'own.deleteConfirm')}
              </Button>
            </>
          }
        >
          <Text as="p">{t('comments', 'own.deleteBody')}</Text>
          {deleteError && (
            <Notice tone="danger" role="alert">
              {t('comments', errorKey(deleteError))}
            </Notice>
          )}
        </Dialog>
      )}
      <Text role="status" className="pb-sr">
        {status}
      </Text>
    </>
  );

  return { sectionOf, editing: editor, rowActions, overlays };
}
