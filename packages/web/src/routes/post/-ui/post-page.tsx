import type { ReactNode } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { Badge } from '@peblish/ui/components/badge';
import { Card } from '@peblish/ui/components/card';
import { Group } from '@peblish/ui/components/group';
import { BidiText, neutraliseBidi } from '@peblish/ui/components/handle';
import { ExternalLinkIcon } from '@peblish/ui/components/icons';
import { Image } from '@peblish/ui/components/image';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { PostMeta } from '@peblish/ui/components/post-row';
import { Prose } from '@peblish/ui/components/prose';
import { Text } from '@peblish/ui/components/text';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { communityPath, postPath, userPath } from '../../../shell/paths.ts';
import { RailInfo } from '../../../shell/rail-info.tsx';
import { useRecordRecent } from '../../../shell/recent-posts.ts';
import { GateNotice, HideNsfwForm } from '../../c/-ui/gate.tsx';
import { acknowledgeVote } from '../../index/-feed/votes.ts';
import { castVoteFn } from '../-vote.ts';
import type { PostPageData } from '../-load.ts';
import type { ContentActionProps } from '../../-actions/props.ts';
import { NameCardsProvider } from '../../-cards/name-cards.tsx';
import { contentModForms, ModDialogs, ModMenu, ModRailPanel, useModDialog } from '../../modlog/-ui/mod-tools.tsx';
import { ThreadSection } from '../$id/comments/-ui/thread-section.tsx';
import { PostBlock } from './actions/block.tsx';
import { PostModerate } from './actions/moderate.tsx';
import { PostReport } from './actions/report.tsx';
import { PostSave } from './actions/save.tsx';
import { ActionForm } from './action-form.tsx';
import { asPostError, errorKey } from './errors.ts';
import { FollowBell, FollowBellButton, useFollowThread } from './follow-thread.tsx';
import { PostHeader } from './post-header.tsx';
import { GateRail, PostRail, ThreadFactsPanel } from './post-rail.tsx';
import { PostPills } from './post-pills.tsx';
import { isWithheld } from '../-withheld.ts';

// The post page (Commons' Thread.tsx, PostDetail): its view header, the post (a feed row's meta line, title, flags, picture or link, body, the pill row of vote, comments, Share and Copy link, then
// the author's own actions and the action slots: Save, report for REP, block for E1, moderate for MODF, for
// a signed-in viewer; a moderator's tools pin it too), the thread, and the rail. Left out on purpose: lock authoring, hide,
// crosspost and post series. Follow thread is the view header's bell (follow-thread.tsx). The NSFW gate
// replaces the post (GateNotice, from the loader's `kind: 'gate'`), and tombstone states withhold their
// content in core (readPost); this only lays out what it was given.

export function PostPage({ data, error }: { data: PostPageData; error?: string | undefined }) {
  useRouteHydrated();
  return data.kind === 'gate' ? (
    <>
      {/* A follower whose thread is gated since keeps its Unfollow: a plain form, so it works without scripts. */}
      <PostHeader handle={data.handle} trailing={data.unfollow && <FollowBellButton postId={data.unfollow} on pending={false} />} />
      <GateNotice data={data} error={error} />
      <GateRail handle={data.handle} />
    </>
  ) : (
    <PostContent data={data} error={error} />
  );
}

/**
 * Where Save's answer lands without scripts: this page as the reader has it (the thread's sort and page
 * among its query), less an `error` an earlier answer left, so it is not shown again. The hash stays out
 * (the server never sees it, so the form would differ between the server and the browser). Past the
 * endpoint's 2,000 characters (saved/-post.ts), the post itself. The endpoint checks it is a path here (safeRedirect).
 */
function useSaveBack(post: string): string {
  const here = useRouterState({ select: ({ location }) => `${location.pathname}${location.searchStr}` });
  const url = new URL(here, 'http://here.invalid');
  url.searchParams.delete('error');
  const back = `${url.pathname}${url.search}`;
  return back.length <= 2000 ? back : post;
}

/** Where a link post goes: its picture or a box with the domain and the address, which opens it. */
function PostMedia({ data }: { data: Extract<PostPageData, { kind: 'post' }> }) {
  const { t } = useTranslate();
  const { post } = data;
  if (data.image) {
    const picture = (
      <Image src={data.image} alt={neutraliseBidi(post.title)} loading="lazy" radius="md" fit="contain" className="post-image__img" />
    );
    return post.url ? (
      <Link className="post-image" href={post.url} rel="noopener noreferrer nofollow ugc">
        {picture}
      </Link>
    ) : (
      <div className="post-image">{picture}</div>
    );
  }
  if (!post.url) return null;
  return (
    <Link className="post-link" href={post.url} rel="noopener noreferrer nofollow ugc">
      {data.thumbnail && (
        <Image src={data.thumbnail} alt="" loading="lazy" width={64} height={64} radius="sm" className="post-link__thumb" />
      )}
      <span className="post-link__text">
        {/* Someone else's address: isolated and left to right, like a handle's host. */}
        <Text size="sm" variant="label" className="post-link__domain">
          <bdi dir="ltr">{data.domain ? neutraliseBidi(data.domain) : t('posts', 'link.open')}</bdi>
        </Text>
        <Text size="xs" color="muted" className="post-link__url">
          <bdi dir="ltr">{neutraliseBidi(post.url.replace(/^https?:\/\//, ''))}</bdi>
        </Text>
      </span>
      <ExternalLinkIcon className="post-link__icon" />
    </Link>
  );
}

function PostContent({ data, error }: { data: Extract<PostPageData, { kind: 'post' }>; error?: string | undefined }) {
  const { t, locale } = useTranslate();
  const { post, moderator, viewerId, viewerAdmin } = data;
  const back = postPath(post.id);
  const isAuthor = viewerId === post.author.id;
  const withheld = post.deleted ? 'deleted' : post.removed && !moderator ? 'removed' : null;
  // Recent posts (the feeds' tile) remembers a post that is shown, not a tombstone or one removed.
  useRecordRecent(post.deleted || post.removed ? null : post.id);
  const count = post.counts.comments;
  const countLabel = count === 1 ? t('posts', 'comments.one') : t('posts', 'comments.other', { count });
  const shownError = asPostError(error);
  // Follow thread for a signed-in reader of a live post; Unfollow stays wherever the thread is followed.
  const followable = viewerId !== null && (post.watching === true || (!post.removed && !post.deleted));
  const follow = useFollowThread(post.id, post.watching === true);
  const saveBack = useSaveBack(back);
  const badgeLabels = { admin: t('posts', 'badge.admin'), moderator: t('posts', 'badge.moderator'), op: '' };
  // A tombstone's author comes only to staff and the author (-withheld.ts postForViewer).
  const withheldAuthor = isWithheld(post.author);
  // The slots get the post for a signed-in viewer; a removed or deleted post still has them for staff (a
  // moderator restores it). Where its author is withheld, as in the thread, there is no slot at all.
  const actions: ContentActionProps | null =
    viewerId && !withheldAuthor
      ? {
          target: { kind: 'post', id: post.id },
          author: post.author,
          community: post.community,
          removed: post.removed,
          deleted: post.deleted,
          viewer: { actorId: viewerId, moderator, admin: viewerAdmin },
          back,
          pins: { community: post.featured, home: post.featuredLocal },
          locked: post.locked,
        }
      : null;
  // A moderator's tools, in the aside and (where it gives way) the action row, opening dialogs (modlog/-ui/mod-tools.tsx).
  const modForms = actions ? contentModForms(t, 'post', actions) : [];
  const modDialog = useModDialog(modForms);

  let body: ReactNode;
  if (withheld) {
    body = (
      <Card.Root variant="filled" padding="md" className="post-notice" data-state={withheld}>
        <Text as="h1" variant="title" size="md" className="post-notice__title">
          {t('posts', withheld === 'deleted' && isAuthor ? 'deleted.titleMine' : `${withheld}.title`)}
        </Text>
        <Text as="p" color="muted" className="post-notice__body">
          {t('posts', `${withheld}.body`)}
        </Text>
      </Card.Root>
    );
  } else {
    body = (
      <div className="post-content">
        <Text as="h1" variant="heading" size="sm" id="post-title" className="post-title">
          <BidiText text={post.title} />
        </Text>
        {(post.locked || post.featured || post.featuredLocal || post.sensitive || post.nsfl || data.spoiler) && (
          <div className="post-flags">
            {(post.featured || post.featuredLocal) && <Badge kind="pinned">{t('posts', 'flag.pinned')}</Badge>}
            {post.locked && <Badge kind="locked">{t('posts', 'flag.locked')}</Badge>}
            {post.nsfl ? (
              <Badge kind="nsfl">{t('posts', 'flag.nsfl')}</Badge>
            ) : (
              post.sensitive && <Badge kind="nsfw">{t('posts', 'flag.sensitive')}</Badge>
            )}
            {data.spoiler && <Badge tone="warning">{t('posts', 'flag.spoiler')}</Badge>}
            {(post.sensitive || post.nsfl) && viewerId && <HideNsfwForm handle={post.community.handle} back={back} />}
          </div>
        )}
        <PostMedia data={data} />
        {/* The HTML comes from the Markdown renderer or the sanitiser (-load.ts), never from anywhere else. */}
        {post.contentHtml && <Prose className="post-text" html={post.contentHtml} />}
      </div>
    );
  }

  return (
    <>
      <PostHeader
        handle={post.community.handle}
        trailing={
          <>
            {followable && <FollowBell postId={post.id} follow={follow} />}
            {!withheld && data.facts && (
              <RailInfo label={t('posts', 'rail.label')}>
                <ThreadFactsPanel post={post} facts={data.facts} />
              </RailInfo>
            )}
          </>
        }
      />
      {/* Keyed by the post: the router reuses this component when a link goes from one post to another, and
          the vote control's optimistic vote and queue, the thread's and the forms' state belong to one post. */}
      {/* The byline's names and the thread's authors open hover cards, kept per person and this community. */}
      <NameCardsProvider community={post.community.handle}>
        <main key={post.id} className="pb-page post-page" data-state={withheld ?? 'visible'}>
          <article className="post" aria-labelledby={withheld ? undefined : 'post-title'}>
            {/* The feed row's meta line (PostMeta), the age included: the exact time is the rail's Posted. */}
            <PostMeta
              post={post}
              hrefs={{ community: communityPath(post.community), author: userPath(post.author) }}
              badges={badgeLabels}
              locale={locale}
              communityAvatarSrc={data.avatars.community.src}
              communityInitial={data.avatars.community.initial}
              author={withheldAuthor ? null : data.avatars.author}
            />
            {body}
            {shownError && (
              <Notice tone="danger" role="alert" className="post-error">
                {t('posts', errorKey(shownError))}
              </Notice>
            )}
            {moderator && post.removed && !post.deleted && (
              <Notice tone="warning" className="post-hint">
                {t('posts', 'removed.banner')}
              </Notice>
            )}
            <PostPills
              post={post}
              // A refusal throws, which puts the arrows and the score back.
              onVote={async (value) => {
                const result = await castVoteFn({ data: { target: { kind: 'post', id: post.id }, value } });
                if (!result.ok) throw new Error(result.reason);
                // The feeds lay it over a read that was already on its way (index/-feed/votes.ts).
                acknowledgeVote(post.id, result.value, result.tally);
              }}
              voteDisabled={viewerId === null || withheld !== null}
              share={!withheld}
            />
            {((isAuthor && !post.removed) || actions) && (
              <div className="post-manage">
                {isAuthor && !post.removed && (
                  <Group className="post-own" aria-label={t('posts', 'action.you')}>
                    {!post.deleted && <Link href={`/submit?edit=${post.id}`}>{t('posts', 'action.edit')}</Link>}
                    {post.deleted ? (
                      <ActionForm action={back} intent="restore" label={t('posts', 'action.restore')} />
                    ) : (
                      <ActionForm action={back} intent="delete" label={t('posts', 'action.delete')} />
                    )}
                  </Group>
                )}
                {actions && (
                  <>
                    <PostSave post={post} withheld={withheld !== null} back={saveBack} />
                    <PostReport {...actions} />
                    <PostBlock {...actions} />
                    <PostModerate {...actions} />
                    <ModMenu items={modForms} onOpen={modDialog.open} />
                  </>
                )}
              </div>
            )}
          </article>
          {/* Lane D's thread: sent and mounted only while data.threadVisible (the gate shows the post and no moderator removed it). The div keeps the #comments anchor. */}
          {data.threadVisible && data.thread ? (
            <ThreadSection data={data.thread} heading={countLabel} />
          ) : (
            <div id="comments" className="post-thread" data-slot="thread" />
          )}
        </main>
      </NameCardsProvider>
      <PostRail
        post={post}
        withheld={withheld !== null}
        facts={data.facts}
        moderation={<ModRailPanel items={modForms} onOpen={modDialog.open} />}
      />
      <ModDialogs forms={modForms} shown={modDialog.shown} onClose={modDialog.close} />
    </>
  );
}
