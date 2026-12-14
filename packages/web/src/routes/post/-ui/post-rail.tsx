import type { ThreadFacts } from '@peblish/core/posts/facts';
import type { ActorRef, PostView } from '@peblish/schema/views';
import type { ReactNode } from 'react';
import { FactList, type Fact } from '@peblish/ui/components/fact-list';
import { BidiText, Handle } from '@peblish/ui/components/handle';
import { Link } from '@peblish/ui/components/link';
import { RailPanel } from '@peblish/ui/components/rail-panel';
import { Text } from '@peblish/ui/components/text';
import { Time } from '@peblish/ui/components/time';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { communityPath, userPath } from '../../../shell/paths.ts';
import { Rail } from '../../../shell/rail.tsx';
import { useThreadFacts } from './thread-facts.tsx';

/**
 * The post's right rail (Commons' Rail.tsx, PostPanels), from what the page already has: where it was
 * posted, then the thread's facts (comments, who started it, when). Left out until their data exists: the
 * community's description, subscribers and Join; the thread's people, last activity and language are
 * `facts` (thread-facts.tsx). Below 62rem the frame hides the rail; the page itself already says the rest (the view
 * header, the meta line, the comments' heading), and the view header's info button opens the times and the facts
 * (ThreadFactsPanel).
 * A withheld post (deleted, or removed to a reader who does not moderate) keeps only where it was posted.
 * A moderator's `moderation` panel (modlog/-ui/mod-tools.tsx) comes first; the info button does not carry it, since where
 * the rail gives way the action row has Mod tools. A comment's page (permalink-page.tsx) draws the same rail, its
 * panel holding the comment's tools.
 */
export function PostRail({
  post,
  withheld,
  facts = null,
  moderation,
}: {
  /** What it shows of the post: the comment page passes these alone. */
  post: Pick<PostView, 'community' | 'author' | 'counts' | 'publishedAt' | 'editedAt'>;
  withheld: boolean;
  facts?: ThreadFacts | null;
  moderation?: ReactNode;
}) {
  const { t, locale } = useTranslate();
  const threadFacts = useThreadFacts(facts);
  const times = usePostTimes(post);
  return (
    <Rail label={t('posts', 'rail.label')}>
      {moderation}
      <PostedIn community={post.community} />
      {!withheld && (
        <RailPanel title={t('posts', 'rail.thread')}>
          <FactList
            size="xs"
            items={[
              { key: 'comments', label: t('posts', 'rail.comments'), value: new Intl.NumberFormat(locale).format(post.counts.comments) },
              {
                key: 'author',
                label: t('posts', 'rail.startedBy'),
                value: (
                  <Link href={userPath(post.author)}>
                    <Handle prefix="@" handle={post.author.handle} />
                  </Link>
                ),
              },
              ...times,
              ...threadFacts,
            ]}
          />
        </RailPanel>
      )}
    </Rail>
  );
}

/**
 * When the post was posted and last edited, to the minute: the meta line gives only its age, as a feed row's
 * does (its exact time only in a title a pointer reaches).
 */
function usePostTimes(post: Pick<PostView, 'publishedAt' | 'editedAt'>): Fact[] {
  const { t, locale } = useTranslate();
  return [
    { key: 'posted', label: t('posts', 'rail.posted'), value: <Time iso={post.publishedAt} locale={locale} format="date-time" /> },
    ...(post.editedAt
      ? [{ key: 'edited', label: t('posts', 'rail.edited'), value: <Time iso={post.editedAt} locale={locale} format="date-time" /> }]
      : []),
  ];
}

/**
 * What the rail's In this thread holds that the page does not say itself (when it was posted and edited, who
 * took part, when it last moved, its language), for the view header's info button (RailInfo) where the rail
 * has given way.
 */
export function ThreadFactsPanel({ post, facts }: { post: Pick<PostView, 'publishedAt' | 'editedAt'>; facts: ThreadFacts }) {
  const { t } = useTranslate();
  const items = [...usePostTimes(post), ...useThreadFacts(facts)];
  return (
    <RailPanel title={t('posts', 'rail.thread')}>
      <FactList size="xs" items={items} />
    </RailPanel>
  );
}

/** Where the post was posted: the community's name, when the page has it, over its handle. */
function PostedIn({ community }: { community: Pick<ActorRef, 'handle' | 'displayName'> }) {
  const { t } = useTranslate();
  return (
    <RailPanel title={t('posts', 'rail.postedIn')}>
      <Link className="pb-link-quiet post-rail__community" href={communityPath(community)}>
        {community.displayName && (
          <Text variant="label" size="sm" className="post-rail__name">
            <BidiText text={community.displayName} />
          </Text>
        )}
        <Text size="sm" color="muted">
          <Handle prefix="!" handle={community.handle} />
        </Text>
      </Link>
    </RailPanel>
  );
}

/**
 * The rail beside the NSFW gate on a post's page: where it was posted, which the gate names already (its
 * forms post to that community), and nothing else. The post's loading host draws a rail, so with this the
 * gate keeps the columns it loaded in, and the centre does not move when the gate arrives.
 */
export function GateRail({ handle }: { handle: string }) {
  const { t } = useTranslate();
  return (
    <Rail label={t('posts', 'rail.label')}>
      <PostedIn community={{ handle, displayName: null }} />
    </Rail>
  );
}
