import { threadFacts } from '@peblish/core/posts/facts';
import { readPost, type Viewer } from '@peblish/core/posts/read';
import { ThreadSortParam } from '@peblish/core/comments/sort';
import { Uuid } from '@peblish/schema/ids';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { pageSession } from '../../../../server/auth.ts';
import { createMarkdownRenderer, siteMarkdown } from '../../../../server/markdown.ts';
import { gateData, requestNsfw } from '../../../c/-gate.ts';
import { commentPath } from '../../../../shell/paths.ts';
import { postForViewer } from '../../-withheld.ts';
import { loadThread, threadShown } from './-thread.ts';
import { input } from '../../../../server/input.ts';

/**
 * A post's thread in the sort asked for, for the thread section once the page is hydrated
 * (the page's own loader sends the sort of the document request). Null when there is no such
 * post or the thread is not shown to this viewer.
 */
export const loadThreadFn = createServerFn({ method: 'GET' })
  .validator(input(type({ postId: Uuid, sort: ThreadSortParam, 'after?': 'string', 'rootId?': Uuid })))
  .handler(async ({ data }) => {
    const session = await pageSession();
    const viewer: Viewer = session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
    const page = await readPost(data.postId, viewer, undefined, requestNsfw());
    if (!page) return null;
    const renderer = await createMarkdownRenderer(await siteMarkdown());
    return loadThread({
      page,
      session,
      renderer,
      sort: data.sort,
      after: data.after ?? null,
      ...(data.rootId && { rootId: data.rootId }),
    });
  });

/**
 * What the permalink page (/post/<id>/comments/<commentId>) shows: the post's title and
 * community for the way back, the thread under the comment, and what the post page's rail draws
 * (post-rail.tsx: the post's community, author, comment count and times, and the thread's facts,
 * as the post page's loader gives them). While the NSFW gate withholds
 * the post the answer is `kind: 'gate'` and nothing of the post or its comments, and it is null
 * when the post or the comment does not exist.
 */
export const loadPermalinkFn = createServerFn({ method: 'GET' })
  .validator(input(type({ postId: 'string', commentId: 'string', sort: ThreadSortParam, 'after?': 'string' })))
  .handler(async ({ data }) => {
    if (!Uuid.allows(data.postId) || !Uuid.allows(data.commentId)) return null;
    const session = await pageSession();
    const viewer: Viewer = session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
    const page = await readPost(data.postId, viewer, undefined, requestNsfw());
    if (!page) return null;
    if (page.gate !== 'none')
      return gateData({
        subject: 'post',
        gate: page.gate,
        handle: page.view.community.handle,
        back: commentPath(data.postId, data.commentId),
      });
    const renderer = await createMarkdownRenderer(await siteMarkdown());
    // Under a removed post the comments are not shown, and the page is simply not there.
    if (!threadShown(page)) return null;
    const thread = await loadThread({ page, session, renderer, sort: data.sort, after: data.after ?? null, rootId: data.commentId });
    if (!thread) return null;
    const { community, author, counts, publishedAt, editedAt } = postForViewer(page, viewer?.actorId ?? null);
    // As the post page has it (post/-load.ts): a deleted post, or one removed to a reader who does not moderate, is withheld.
    const withheld = page.view.deleted || (page.view.removed && !page.moderator);
    return {
      kind: 'thread' as const,
      /** The post this page adds to the browser's Recent posts: its id as stored, or null when it is removed or deleted (for moderators too). */
      recent: page.view.deleted || page.view.removed ? null : page.view.id,
      postTitle: page.view.title,
      communityHandle: page.view.community.handle,
      thread,
      rail: {
        post: { community, author, counts, publishedAt, editedAt },
        withheld,
        facts: withheld ? null : await threadFacts(page.view.id, viewer),
      },
    };
  });
