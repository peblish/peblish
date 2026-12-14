import type { CommentMenuLabels, CommentMenuSection } from '@peblish/ui/components/comment-thread';
import { useCallback, useMemo, useState } from 'react';
import { useTranslate } from '../../../../../i18n/use-translate.ts';
import type { ContentActionProps } from '../../../../-actions/props.ts';
import { contentModForms, ModDialogs, type ModDialogState } from '../../../../modlog/-ui/mod-tools.tsx';

/**
 * A moderator's tools for a list of comment rows (a thread, a profile's comments): each row's Remove or Restore
 * comment and Ban author as its More actions menu's "Mod tools" section (`sectionOf`), each opening its form in a centred dialog
 * (`dialogs`, rendered once for the list with the open row's slot props). Without scripts the rows keep the
 * forms in place (actions/moderate.tsx). No address opens these: a person card's Ban goes to the comment's own
 * page, whose aside has the tools (permalink-page.tsx).
 */
export function useRowMod() {
  const { t, locale } = useTranslate();
  // Which row's form is open (or closing): the form as it was when opened, as useModDialog keeps it.
  const [shown, setShown] = useState<(ModDialogState & { target: string }) | null>(null);
  // The rows call this while they render, so it keeps its identity while the locale does (their memo holds).
  const sectionOf = useCallback(
    (props: ContentActionProps): CommentMenuSection => ({
      id: 'mod',
      title: t('modlog', 'tools.menu'),
      items: contentModForms(t, 'comment', props).map((form) => ({
        id: form.id,
        label: form.label,
        onAction: () => setShown({ form, open: true, target: props.target.id }),
      })),
    }),
    // oxlint-disable-next-line react/exhaustive-deps
    [locale],
  );
  const labels = useMemo<CommentMenuLabels>(
    () => ({ more: t('comments', 'action.more'), menu: t('comments', 'action.menu') }),
    // oxlint-disable-next-line react/exhaustive-deps
    [locale],
  );
  return {
    sectionOf,
    labels,
    /** The comment whose form is open or closing, for the caller to find its slot props. */
    target: shown?.target ?? null,
    /**
     * The open row's dialogs, from its slot props as they are now: after a removal the reload turns Remove into
     * Restore under the same id (ModDialogs keeps the closing one).
     */
    dialogs: (props: ContentActionProps | null) => (
      <ModDialogs
        forms={props ? contentModForms(t, 'comment', props) : []}
        shown={shown}
        onClose={() => setShown((current) => current && { ...current, open: false })}
      />
    ),
  };
}
