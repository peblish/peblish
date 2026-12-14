import { Breadcrumbs } from '@peblish/ui/components/breadcrumbs';
import { neutraliseBidi } from '@peblish/ui/components/handle';
import { Link } from '@peblish/ui/components/link';
import { Text } from '@peblish/ui/components/text';
import { GateNotice } from '../../../../c/-ui/gate.tsx';
import { useTranslate } from '../../../../../i18n/use-translate.ts';
import { useRouteHydrated } from '../../../../../shell/hydration.ts';
import { commentPath, communityPath, postPath } from '../../../../../shell/paths.ts';
import type { loadPermalinkFn } from '../-thread-fn.ts';
import { NameCardsProvider } from '../../../../-cards/name-cards.tsx';
import type { ContentActionProps } from '../../../../-actions/props.ts';
import { contentModForms, ModDialogs, ModMenu, ModRailPanel, useModDialog } from '../../../../modlog/-ui/mod-tools.tsx';
import { RailInfo } from '../../../../../shell/rail-info.tsx';
import { useRecordRecent } from '../../../../../shell/recent-posts.ts';
import { PostHeader } from '../../../-ui/post-header.tsx';
import { GateRail, PostRail, ThreadFactsPanel } from '../../../-ui/post-rail.tsx';
import { ThreadSection } from './thread-section.tsx';

// /post/<id>/comments/<commentId>: "Continue this thread". One comment and what is under it,
// with the way back to the post and to the comment above. The comment it starts from has its
// author's Edit and Delete in its row, as in the thread (own.tsx). Like the post page it has its own view header, "Post in !community", in every
// state (the route says `viewHeader: 'own'`), and the post's rail (post-rail.tsx) with, for a moderator, the
// comment's tools first; where the rail gives way they are the comment's Mod tools, and the header's info
// button has the thread's facts, as on the post page.

export type PermalinkData = NonNullable<Awaited<ReturnType<typeof loadPermalinkFn>>>;

export function PermalinkPage({ data, postId, error }: { data: PermalinkData; postId: string; error?: string | undefined }) {
  useRouteHydrated();
  if (data.kind === 'gate')
    return (
      <>
        <PostHeader handle={data.handle} />
        <GateNotice data={data} error={error} />
        <GateRail handle={data.handle} />
      </>
    );
  return <PermalinkThread data={data} postId={postId} />;
}

function PermalinkThread({ data, postId }: { data: Extract<PermalinkData, { kind: 'thread' }>; postId: string }) {
  const { t } = useTranslate();
  const { thread, rail } = data;
  useRecordRecent(data.recent);
  const focus = thread.comments.find((comment) => comment.id === thread.focus?.id);
  const { actions } = thread;
  // The comment's slot props, as its row in the thread has them (thread-section.tsx): a tombstone's only for its moderators.
  const slot: ContentActionProps | null =
    actions && focus && (!(focus.removed || focus.deleted) || actions.viewer.moderator || actions.viewer.admin)
      ? {
          target: { kind: 'comment', id: focus.id },
          author: focus.author,
          community: actions.community,
          removed: focus.removed,
          deleted: focus.deleted,
          viewer: actions.viewer,
          back: `${commentPath(postId, focus.id)}#comment-${focus.id}`,
        }
      : null;
  // The comment's tools, in the aside and (where it gives way) its action row, opening dialogs (modlog/-ui/mod-tools.tsx).
  const modForms = slot ? contentModForms(t, 'comment', slot) : [];
  const modDialog = useModDialog(modForms);
  return (
    <>
      <PostHeader
        handle={data.communityHandle}
        trailing={
          !rail.withheld &&
          rail.facts && (
            <RailInfo label={t('posts', 'rail.label')}>
              <ThreadFactsPanel post={rail.post} facts={rail.facts} />
            </RailInfo>
          )
        }
      />
      <main className="pb-page post-page th-permalink">
        <Breadcrumbs
          aria-label={t('comments', 'permalink.trail')}
          className="th-trail"
          items={[
            { id: 'community', label: `!${neutraliseBidi(data.communityHandle)}`, href: communityPath({ handle: data.communityHandle }) },
            { id: 'post', label: data.postTitle, href: postPath(postId) },
            { id: 'comment', label: t('comments', 'permalink.crumb') },
          ]}
        />
        <Text as="h1" variant="heading" size="sm" className="th-title">
          {t('comments', 'permalink.title', { title: data.postTitle })}
        </Text>
        <Text as="p" color="muted" className="th-trail">
          {t('comments', 'permalink.single')} <Link href={`${postPath(postId)}#comments`}>{t('comments', 'permalink.all')}</Link>
          {thread.focus?.parentId && (
            <>
              {' · '}
              <Link href={commentPath(postId, thread.focus.parentId)}>{t('comments', 'permalink.parent')}</Link>
            </>
          )}
        </Text>
        {/* The thread's authors open hover cards, kept per person and the post's community. */}
        <NameCardsProvider community={data.communityHandle}>
          <ThreadSection data={thread} focusActions={<ModMenu items={modForms} onOpen={modDialog.open} />} />
        </NameCardsProvider>
      </main>
      <PostRail
        post={rail.post}
        withheld={rail.withheld}
        facts={rail.facts}
        moderation={<ModRailPanel items={modForms} onOpen={modDialog.open} />}
      />
      <ModDialogs forms={modForms} shown={modDialog.shown} onClose={modDialog.close} />
    </>
  );
}
