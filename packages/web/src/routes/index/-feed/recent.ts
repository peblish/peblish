import { readPostsById } from '@peblish/core/feeds/read';
import type { Viewer } from '@peblish/core/posts/read';
import { Uuid } from '@peblish/schema/ids';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { pageSession } from '../../../server/auth.ts';
import { input } from '../../../server/input.ts';
import { createMarkdownRenderer } from '../../../server/markdown.ts';
import { readsOnly } from '../../../shell/kept-pages.ts';
import { recentMax } from '../../../shell/recent-posts.ts';
import { feedItem } from './items.ts';

/** At most recentMax post ids, and nothing else. */
export const RecentIds = type({ '+': 'reject', ids: Uuid.array().atMostLength(recentMax) });

/**
 * The browser's recently viewed posts (shell/recent-posts.ts) for the feeds' Recent posts tile, fresh: the
 * ones the All feed would show this viewer now (core's readPostsById), in the order asked. Any other is left
 * out without a word, so the answer never tells a hidden post from one that does not exist. A POST, so the
 * ids travel in the body: never in an address, and so never in a log line (which names the function alone,
 * server/endpoint.ts); marked `readsOnly`, so the read leaves the kept pages alone (shell/kept-pages.ts). Each
 * row carries only what the tile draws; a sensitive post's picture is not sent, only that it has one (`covered`).
 */
export const loadRecentPosts = createServerFn({ method: 'POST' })
  .middleware([readsOnly])
  .validator(input(RecentIds))
  .handler(async ({ data }) => {
    const session = await pageSession();
    const viewer: Viewer = session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
    const views = await readPostsById(data.ids, viewer);
    const renderer = await createMarkdownRenderer();
    const posts = views.map((view) => {
      const { post, thumbnailSrc, communityAvatarSrc, communityInitial } = feedItem(view, renderer.image);
      const sensitive = post.sensitive || post.nsfl;
      return {
        id: post.id,
        title: post.title,
        community: post.community.handle,
        publishedAt: post.publishedAt,
        nsfw: post.sensitive,
        nsfl: post.nsfl,
        score: post.counts.upvotes - post.counts.downvotes,
        comments: post.counts.comments,
        thumbnailSrc: sensitive ? null : thumbnailSrc,
        covered: sensitive && thumbnailSrc !== null,
        communityAvatarSrc,
        communityInitial,
      };
    });
    return { now: new Date().toISOString(), posts };
  });

export type RecentPost = Awaited<ReturnType<typeof loadRecentPosts>>['posts'][number];
