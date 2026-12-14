import { CommentMoreMenu } from '@peblish/ui/components/comment-thread';
import { EmptyState } from '@peblish/ui/components/empty-state';
import { Handle } from '@peblish/ui/components/handle';
import { Link } from '@peblish/ui/components/link';
import { LinkTabs } from '@peblish/ui/components/link-tabs';
import { Pager } from '@peblish/ui/components/pager';
import { PostRow } from '@peblish/ui/components/post-row';
import { Prose } from '@peblish/ui/components/prose';
import { Text } from '@peblish/ui/components/text';
import { Time } from '@peblish/ui/components/time';
import { DensityControl } from '@peblish/ui/density/density-control';
import { profileSorts, profileTabs } from '@peblish/core/profiles/input';
import { useTranslate } from '../../../../i18n/use-translate.ts';
import { useDensityLabels, usePostCardLabels } from '../../../../shell/labels.ts';
import { communityPath, postPath, commentPath, userPath } from '../../../../shell/paths.ts';
import { usePrefs } from '../../../../shell/prefs.tsx';
import { acknowledgeVote } from '../../../index/-feed/votes.ts';
import { castVoteFn } from '../../../post/-vote.ts';
import { CommentBlock } from '../../../post/$id/comments/-ui/actions/block.tsx';
import { CommentModerate } from '../../../post/$id/comments/-ui/actions/moderate.tsx';
import { CommentReport } from '../../../post/$id/comments/-ui/actions/report.tsx';
import { useRowMod } from '../../../post/$id/comments/-ui/row-mod.tsx';
import type { ContentActionProps, SlotViewer } from '../../../-actions/props.ts';
import type { ProfileData, ProfileEntry } from '../-load.ts';
import { profileHref } from '../-search.ts';

type Comment = Extract<ProfileEntry, { kind: 'comment' }>;

/** What a comment row's action slots get, or null for a reader who is signed out. */
function slotOf({ view, community }: Comment, data: ProfileData, path: string): ContentActionProps | null {
  const viewer: SlotViewer | null = data.viewer && {
    actorId: data.viewer.actorId,
    moderator: data.moderatedCommunities.some((moderated) => moderated.id === community.id),
    admin: data.viewer.admin,
  };
  return (
    viewer && {
      target: { kind: 'comment', id: view.id },
      author: data.person,
      community,
      removed: false,
      deleted: false,
      viewer,
      back: `${path}#comment-${view.id}`,
    }
  );
}

/**
 * A comment in the list: a flat row like the post rows beside it (PostRow), in every density. Reply, Report and
 * Block in its action row; a moderator's tools in its More actions menu, as a thread's row has them (row-mod.tsx).
 * The author's own Edit and Delete are not here: they open in the thread, on the comment's page, where Reply leads.
 */
function CommentRow({ entry, data, path, mod }: { entry: Comment; data: ProfileData; path: string; mod: ReturnType<typeof useRowMod> }) {
  const { t, locale } = useTranslate();
  const { view, post, community } = entry;
  const slot = slotOf(entry, data, path);
  return (
    <li className="prof-comment" id={`comment-${view.id}`}>
      <div className="prof-comment-body">
        <Text as="p" size="sm" color="muted" className="prof-comment-meta">
          <Text variant="label" size="sm" color="default">
            {t('profiles', 'comment.score', { count: view.counts.upvotes - view.counts.downvotes })}
          </Text>{' '}
          {t('profiles', 'comment.on')} <Link href={postPath(post.id)}>{post.title}</Link> {t('profiles', 'comment.in')}{' '}
          <Link href={communityPath(community)}>
            <Handle prefix="!" handle={community.handle} />
          </Link>
          {' · '}
          {/* Against the loader's clock, so the server and the browser print the same age. */}
          <Time iso={view.publishedAt} locale={locale} now={new Date(data.now)} />
        </Text>
        {view.contentHtml && <Prose html={view.contentHtml} className="prof-comment-text" />}
        {/* A div: the slots hold forms and menus, which a <p> cannot contain (the parser would close it). */}
        <div className="prof-comment-actions">
          <Link href={commentPath(post.id, view.id)}>{t('profiles', 'comment.reply')}</Link>
          {slot && (
            <>
              <CommentReport {...slot} />
              <CommentBlock {...slot} />
              <CommentMoreMenu labels={mod.labels} sections={[mod.sectionOf(slot)]} />
              <CommentModerate {...slot} />
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/** The tabs, the sort and density controls, the list and its page links (profile-side.html). */
export function Activity({ data, path }: { data: ProfileData; path: string }) {
  const { t, locale } = useTranslate();
  const { prefs, setPrefs } = usePrefs();
  const densityLabels = useDensityLabels();
  const postLabels = usePostCardLabels();
  const here = { tab: data.tab, sort: data.sort };
  const mod = useRowMod();
  const modEntry = data.entries.find((entry): entry is Comment => entry.kind === 'comment' && entry.view.id === mod.target);
  const countOf = { overview: null, posts: data.counts.posts, comments: data.counts.comments } as const;
  return (
    <>
      <LinkTabs
        aria-label={t('profiles', 'tabs.label')}
        items={profileTabs.map((tab) => {
          const count = countOf[tab];
          return {
            to: profileHref(path, { tab, sort: data.sort }),
            active: tab === data.tab,
            label: (
              <>
                {t('profiles', `tab.${tab}`)}
                {count !== null && (
                  <Text color="muted" className="prof-tab-count">
                    {' '}
                    {new Intl.NumberFormat(locale).format(count)}
                  </Text>
                )}
              </>
            ),
          };
        })}
      />
      <div className="prof-toolbar">
        <LinkTabs
          aria-label={t('profiles', 'sort.label')}
          variant="segment"
          size="sm"
          items={profileSorts.map((sort) => ({
            to: profileHref(path, { tab: data.tab, sort }),
            active: sort === data.sort,
            label: t('profiles', `sort.${sort}`),
          }))}
        />
        <DensityControl value={prefs.density} onChange={(density) => setPrefs({ density })} labels={densityLabels} />
      </div>

      {data.entries.length === 0 ? (
        <EmptyState title={t('profiles', `empty.${data.tab}`)} />
      ) : (
        <ul className="prof-list pb-rows" data-density={prefs.density} aria-label={t('profiles', 'list.posts')}>
          {data.entries.map((entry) =>
            entry.kind === 'post' ? (
              <li key={entry.item.post.id}>
                <PostRow
                  post={entry.item.post}
                  density={prefs.density}
                  hrefs={{
                    post: postPath(entry.item.post.id),
                    community: communityPath(entry.item.post.community),
                    author: userPath(entry.item.post.author),
                  }}
                  labels={postLabels}
                  locale={locale}
                  onVote={async (value) => {
                    const result = await castVoteFn({ data: { target: { kind: 'post', id: entry.item.post.id }, value } });
                    if (!result.ok) throw new Error(result.reason);
                    acknowledgeVote(entry.item.post.id, result.value, result.tally);
                  }}
                  voteDisabled={!data.viewer || entry.item.post.deleted}
                  now={new Date(data.now)}
                  thumbnailSrc={entry.item.thumbnailSrc}
                  authorAvatarSrc={entry.item.authorAvatarSrc}
                  authorInitial={entry.item.authorInitial}
                  communityAvatarSrc={entry.item.communityAvatarSrc}
                  communityInitial={entry.item.communityInitial}
                />
              </li>
            ) : (
              <CommentRow key={entry.view.id} entry={entry} data={data} path={profileHref(path, here)} mod={mod} />
            ),
          )}
        </ul>
      )}

      {mod.dialogs(modEntry ? slotOf(modEntry, data, profileHref(path, here)) : null)}

      <Pager
        aria-label={t('profiles', 'pages.label')}
        first={data.after ? { href: profileHref(path, here), label: t('profiles', 'pages.first') } : undefined}
        next={data.next ? { href: profileHref(path, { ...here, after: data.next }), label: t('profiles', 'pages.next') } : undefined}
      />
    </>
  );
}
