import type { BadgeLabels } from '@peblish/ui/components/badge';
import type { CommentThreadLabels } from '@peblish/ui/components/comment-thread';
import type { PostCardLabels } from '@peblish/ui/components/post-card';
import type { ProseLabels } from '@peblish/ui/components/prose';
import type { ReplyBarLabels } from '@peblish/ui/components/reply-bar';
import type { VoteControlLabels } from '@peblish/ui/components/vote-control';
import type { DensityControlLabels } from '@peblish/ui/density/density-control';
import type { FieldLabels } from '@peblish/ui/components/field-problem';
import type { MuxLabels } from '@peblish/ui/locale';
import { useMemo } from 'react';
import { useTranslate } from '../i18n/use-translate.ts';
import { translate, translatePlural, type MessageKey } from '../i18n/translate.ts';

// The strings @peblish/ui components take as props, built from the `ui` catalogue in the
// request's locale. A page passes `labels` straight through:
//   const labels = usePostCardLabels(); <PostCard labels={labels} locale={locale} ... />

export function useVoteLabels(): VoteControlLabels {
  const { t } = useTranslate();
  return { group: t('ui', 'vote.group'), up: t('ui', 'vote.up'), down: t('ui', 'vote.down') };
}

function useBadgeLabels(): BadgeLabels {
  const { t } = useTranslate();
  return { admin: t('ui', 'badge.admin'), moderator: t('ui', 'badge.moderator'), op: t('ui', 'badge.op') };
}

export function usePostCardLabels(): PostCardLabels {
  const { locale, t } = useTranslate();
  return {
    vote: useVoteLabels(),
    // The catalogue's name for a card's vote group: "Vote on {title}".
    voteOn: (title) => t('posts', 'vote.on', { title }),
    badges: useBadgeLabels(),
    pinned: t('ui', 'post.pinned'),
    locked: t('ui', 'post.locked'),
    nsfw: t('ui', 'post.nsfw'),
    nsfl: t('ui', 'post.nsfl'),
    removed: t('ui', 'post.removed'),
    deleted: t('ui', 'post.deleted'),
    comments: (count) => translatePlural(locale, 'ui', 'post.comments', count),
    share: t('ui', 'post.share'),
    hide: t('ui', 'post.hide'),
    cover: { hidden: t('ui', 'cover.hidden'), show: t('ui', 'cover.show') },
  };
}

export function useCommentThreadLabels(): CommentThreadLabels {
  const { locale, t } = useTranslate();
  return {
    vote: useVoteLabels(),
    badges: useBadgeLabels(),
    section: t('ui', 'thread.section'),
    collapse: (replies) => (replies === 0 ? t('ui', 'thread.collapse') : translatePlural(locale, 'ui', 'thread.collapseReplies', replies)),
    expand: (replies) => (replies === 0 ? t('ui', 'thread.expand') : translatePlural(locale, 'ui', 'thread.expandReplies', replies)),
    hiddenReplies: (replies) => translatePlural(locale, 'ui', 'thread.hidden', replies),
    lowScore: (score, threshold) => t('ui', 'thread.lowScore', { score, threshold }),
    show: t('ui', 'thread.show'),
    continueThread: t('ui', 'thread.continue'),
    moreReplies: (replies) => translatePlural(locale, 'ui', 'thread.more', replies),
    removed: t('ui', 'thread.removed'),
    deleted: t('ui', 'thread.deleted'),
    blocked: t('ui', 'thread.blocked'),
    edited: t('ui', 'thread.edited'),
    reply: t('ui', 'thread.reply'),
    share: t('ui', 'thread.share'),
  };
}

export function useReplyBarLabels(): ReplyBarLabels {
  const { t } = useTranslate();
  return {
    region: t('ui', 'reply.region'),
    field: t('ui', 'reply.field'),
    placeholder: t('ui', 'reply.placeholder'),
    submit: t('ui', 'reply.submit'),
    replyingTo: t('ui', 'reply.replyingTo'),
    postInstead: t('ui', 'reply.postInstead'),
    cancel: t('ui', 'reply.cancel'),
  };
}

export function useDensityLabels(): DensityControlLabels {
  const { t } = useTranslate();
  return {
    group: t('ui', 'density.group'),
    card: t('ui', 'density.card'),
    classic: t('ui', 'density.classic'),
    compact: t('ui', 'density.compact'),
  };
}

/** Prose's one string; the root provides it (ProseLabelsProvider), so every page that renders content has it. */
export function useProseLabels(): ProseLabels {
  const { t } = useTranslate();
  const revealSpoiler = t('ui', 'prose.spoiler');
  return useMemo(() => ({ revealSpoiler }), [revealSpoiler]);
}

/** What a form field says when the browser refuses its value; the root provides it (FieldLabelsProvider), so every field has it. */
export function useFieldLabels(): FieldLabels {
  const { locale } = useTranslate();
  return useMemo(() => {
    const t = (key: MessageKey<'ui'>) => translate(locale, 'ui', key);
    return {
      locale,
      required: t('field.required'),
      requiredCheck: t('field.requiredCheck'),
      requiredChoice: t('field.requiredChoice'),
      email: t('field.email'),
      url: t('field.url'),
      tooShort: t('field.tooShort'),
      tooLong: t('field.tooLong'),
      pattern: t('field.pattern'),
      rangeUnderflow: t('field.rangeUnderflow'),
      rangeOverflow: t('field.rangeOverflow'),
      invalid: t('field.invalid'),
    };
  }, [locale]);
}

/** Mux UI's own strings, from the `ui` catalogue's `mux.*` keys; a Mux key renamed or left out of the catalogue fails the type check. */
function buildMuxLabels(locale: string): Partial<MuxLabels> {
  const t = (key: MessageKey<'ui'>) => translate(locale, 'ui', key);
  return {
    bannerDismiss: t('mux.bannerDismiss'),
    bannerName: t('mux.bannerName'),
    breadcrumbsName: t('mux.breadcrumbsName'),
    comboBoxShowOptions: t('mux.comboBoxShowOptions'),
    commandPaletteClear: t('mux.commandPaletteClear'),
    commandPaletteClose: t('mux.commandPaletteClose'),
    commandPaletteRemoveChip: t('mux.commandPaletteRemoveChip'),
    commandPaletteResults: t('mux.commandPaletteResults'),
    commandPaletteSearch: t('mux.commandPaletteSearch'),
    dialogClose: t('mux.dialogClose'),
    dropZonePrompt: t('mux.dropZonePrompt'),
    fileTriggerLabel: t('mux.fileTriggerLabel'),
    headerNavCloseNavigation: t('mux.headerNavCloseNavigation'),
    headerNavNavigationName: t('mux.headerNavNavigationName'),
    headerNavOpenNavigation: t('mux.headerNavOpenNavigation'),
    progressBarLoading: t('mux.progressBarLoading'),
    searchFieldClear: t('mux.searchFieldClear'),
    sidebarAccountOffline: t('mux.sidebarAccountOffline'),
    sidebarAccountOnline: t('mux.sidebarAccountOnline'),
    sidebarAccountOptions: t('mux.sidebarAccountOptions'),
    sidebarCloseNavigation: t('mux.sidebarCloseNavigation'),
    sidebarDismiss: t('mux.sidebarDismiss'),
    sidebarNavigationName: t('mux.sidebarNavigationName'),
    sidebarOpenNavigation: t('mux.sidebarOpenNavigation'),
    sidebarSearch: t('mux.sidebarSearch'),
    sidebarToggle: t('mux.sidebarToggle'),
    skeletonLoading: t('mux.skeletonLoading'),
    tabsScrollDown: t('mux.tabsScrollDown'),
    tabsScrollLeft: t('mux.tabsScrollLeft'),
    tabsScrollRight: t('mux.tabsScrollRight'),
    tabsScrollUp: t('mux.tabsScrollUp'),
    toastDismiss: t('mux.toastDismiss'),
    toastFallbackTitle: t('mux.toastFallbackTitle'),
    toastRegion: t('mux.toastRegion'),
  };
}

const muxTables = new Map<string, Partial<MuxLabels>>();

/**
 * The strings Mux UI writes itself (a dialog's close button, a toast's dismiss) in the request's language, for the
 * root's LocaleProvider. One table per locale, made on first use and kept, so Mux gets the same object on every
 * render. English gets none: the `mux.*` English entries mirror Mux's own defaults, which it uses already. Only the
 * keys of the Mux components the app renders are there; the rest stay Mux's English.
 */
export function muxLabels(locale: string): Partial<MuxLabels> | undefined {
  if (new Intl.Locale(locale).language === 'en') return undefined;
  let table = muxTables.get(locale);
  if (!table) {
    table = buildMuxLabels(locale);
    muxTables.set(locale, table);
  }
  return table;
}
