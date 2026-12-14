import { authorize } from '@peblish/core/authz/authorize';
import { showNsfw } from '@peblish/core/communities/gate';
import { fetchLinkPreview, type LinkPreview } from '@peblish/core/links/preview';
import { readPost } from '@peblish/core/posts/read';
import type { Comment } from '@peblish/schema/api/comments';
import type { PostDetail } from '@peblish/schema/api/posts';
import type { Uuid } from '@peblish/schema/ids';
import { postForViewer } from '../../routes/post/-withheld.ts';
import { spendActionBudget } from '../budget.ts';
import type { ApiCaller } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { threadAnswer } from './_read-posts.ts';
import { present, readSite, viewerOf } from './_read-site.ts';

// What the post and comment writes share: the link preview in the composer's order, and the
// written post or comment read back in the read shape. A read-back never refuses for the caller's
// own NSFW choice (it is read with Show, as the composer reads the post it edits), since a 404
// after core has written would tell a client to send it again.

/** Whether the caller may post in the community, or edit the post: core's refusal before anything is fetched or written. */
export async function precheck(caller: ApiCaller, target: { communityId: Uuid } | { postId: Uuid }): Promise<void> {
  unwrap(
    'communityId' in target
      ? await authorize('post.create', caller.principal, target)
      : await authorize('post.update', caller.principal, target),
  );
}

/**
 * The linked page's preview, as the composer fetches it: after the precheck, the link-preview
 * budget, then the fetch. With previews switched off (site.disabled) the post goes ahead without
 * one; any other refusal is the answer.
 */
export async function previewOf(caller: ApiCaller, url: string): Promise<LinkPreview | null> {
  await spendActionBudget(caller, 'link-preview');
  const preview = await fetchLinkPreview(caller.principal, url);
  if (preview.ok) return preview;
  return preview.reason === 'site.disabled' ? null : refuse(preview.reason);
}

/** The address a post links to now, or null for a text post; not found where the caller cannot read it. */
export async function savedLink(caller: ApiCaller, postId: Uuid): Promise<string | null> {
  const page = await readPost(postId, viewerOf(caller), undefined, showNsfw);
  return page ? page.view.url : refuse('target.not_found');
}

/**
 * The post as the read operations answer it, to the caller who just wrote it. Where the age gate
 * withholds it from them (their own post marked sensitive, before they declared 16+) it is the
 * withheld post, as the website's page shows it to them, never a 404.
 */
export async function writtenPost(caller: ApiCaller, id: Uuid): Promise<PostDetail> {
  const viewer = viewerOf(caller);
  const page = await readPost(id, viewer, undefined, showNsfw);
  if (!page) return refuse('target.not_found');
  const site = await readSite();
  const { view } = page;
  return present({
    ...site.post(postForViewer(page, viewer.actorId)),
    body: site.body(page.body, { kind: 'post', id: view.id, apId: view.apId }, view.id),
  });
}

/** The comment as the read operations answer it, to the caller who just wrote it. */
export async function writtenComment(caller: ApiCaller, postId: Uuid, commentId: Uuid): Promise<Comment> {
  const { items } = await threadAnswer(postId, { nsfw: true }, viewerOf(caller), commentId);
  return items.find((comment) => comment.id === commentId) ?? refuse('target.not_found');
}
