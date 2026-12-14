import type { ReportForm } from '@peblish/core/reports/form';
import type { RefusalReason } from '@peblish/schema/refusal';
import { ButtonLink } from '@peblish/ui/components/button-link';
import { lazy, Suspense, useEffect, useId, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { loadReportForm } from '../-load.ts';
import './report.css';

type Target = { kind: 'post' | 'comment' | 'actor'; id: string };
export type Loaded = { form: ReportForm } | { reason: RefusalReason };

// The Mux Dialog with the form in it is split out and loaded on the first click (or earlier, by
// preloadReportDialog): the Dialog and the RadioGroup cost about 48 and 48 kB gzip, which every
// page that shows this link would otherwise pay. ReportControl awaits the import itself before rendering the lazy component, so a
// chunk that fails to load is caught there and never reaches the page's error boundary.
const loadDialog = () => import('./report-dialog.tsx');
const ReportDialog = lazy(loadDialog);

/**
 * Fetches the dialog's code ahead of a show, for a control whose show must open the dialog at
 * once: a hover card's menu, which closes the card as Report is chosen. With the code still to
 * load, the menu finishes closing first and puts focus back on its trigger inside the closing
 * card, which keeps the card open. A failure is left to the show, which falls back to the form page.
 */
export const preloadReportDialog = () => void loadDialog().catch(() => {});

// The one control on the page whose dialog is open or on its way. A click on another Report link
// while the code loads takes over, so two dialogs never mount at once.
let active: string | null = null;
const listeners = new Set<() => void>();
function activate(key: string | null) {
  active = key;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The href of the report form page for `target`, where a click goes without scripts or when the dialog cannot load. */
export const reportHref = (target: Target, back: string) => `/report?${new URLSearchParams({ kind: target.kind, id: target.id, back })}`;

/**
 * The report form in the Mux Dialog, opened from code: `show` loads the dialog's code and the form's
 * data (fetched on the first show for a target, not with the page), and falls back to the form page
 * if either fails. `dialog` is what to render where the dialog lives, and `pending` is true from a
 * show until the dialog is there. One dialog on the page at a time: a show from another control takes
 * over. ReportControl is its link; a hover card's menu calls `show` itself.
 */
export function useReportDialog() {
  const key = useId();
  const mine = useSyncExternalStore(
    subscribe,
    () => active === key,
    () => false,
  );
  const [ready, setReady] = useState(false);
  const [shown, setShown] = useState<{ target: Target; back: string; loaded: Loaded | null } | null>(null);
  // A control that leaves the page (a client navigation while its code loads) gives up its turn.
  useEffect(
    () => () => {
      if (active === key) activate(null);
    },
    [key],
  );

  async function show(target: Target, back: string) {
    if (active === key) return;
    activate(key);
    /** Navigates to the form page, unless another control has taken over since the press. */
    const fallBack = () => {
      if (active === key) window.location.assign(reportHref(target, back));
    };
    const same = shown?.target.kind === target.kind && shown.target.id === target.id && shown.loaded;
    if (!same) setShown({ target, back, loaded: null });
    const form = same ? undefined : loadReportForm({ data: { kind: target.kind, id: target.id } });
    try {
      await loadDialog();
    } catch {
      return fallBack();
    }
    if (active !== key) return;
    setReady(true);
    if (!form) return;
    try {
      const result = await form;
      let loaded: Loaded;
      if (result.ok) {
        const { ok: _ok, back: _back, ...rest } = result;
        loaded = { form: rest };
      } else loaded = { reason: result.reason };
      setShown((current) => (current?.target === target ? { ...current, loaded } : current));
    } catch {
      fallBack();
    }
  }

  function close() {
    if (active === key) activate(null);
  }

  return {
    show,
    pending: mine && !ready,
    dialog: mine && ready && shown && (
      <Suspense fallback={null}>
        <ReportDialog loaded={shown.loaded} back={shown.back} onClose={close} />
      </Suspense>
    ),
  };
}

/**
 * The Report control of every slot: a link to /report that looks like a Mux Button and works
 * without JavaScript. Once hydrated, a plain click opens the same form in a Mux Dialog instead
 * (useReportDialog), and the link shows it is busy until the dialog's code has loaded. The form's
 * data is fetched on the first click, not with the page. If either fails to load, the click goes
 * to /report after all. `look` matches the Block button beside it (BlockAction's looks): `row` is
 * a ghost small button, as in a post's or a comment's action row; `card` a neutral one, as on a
 * profile card or a community header.
 */
export function ReportControl({
  target,
  back,
  label,
  look = 'row',
}: {
  target: Target;
  back: string;
  label?: string;
  look?: 'row' | 'card';
}) {
  const { t } = useTranslate();
  const report = useReportDialog();

  // Mux's Link runs onClick before its own click handling, so preventDefault also stops the router navigation.
  function show(event: MouseEvent<HTMLElement>) {
    // A new tab, a download or a modified click keeps the link's own behaviour.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void report.show(target, back);
  }

  return (
    <>
      <ButtonLink
        href={reportHref(target, back)}
        onClick={show}
        variant={look === 'row' ? 'ghost' : 'neutral'}
        size={look === 'row' ? 'sm' : 'md'}
        className="rp-open"
        // A static busy look (no animation) from the click until the dialog opens. A data attribute
        // of the app's own: Mux takes data-pending for its own state attribute.
        data-opening={report.pending || undefined}
      >
        {label ?? t('reports', 'form.open')}
      </ButtonLink>
      {report.dialog}
    </>
  );
}
