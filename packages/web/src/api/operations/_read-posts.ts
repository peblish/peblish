import { readThread } from '@peblish/core/comments/read';
import { defaultThreadSort } from '@peblish/core/comments/sort';
import { readPost, type Viewer } from '@peblish/core/posts/read';
import type { Comment, ThreadQuery } from '@peblish/schema/api/comments';
import type { PostDetail } from '@peblish/schema/api/posts';
import type { NsfwQuery } from '@peblish/schema/api/wire';
import type { Uuid } from '@peblish/schema/ids';
import { threadVisible } from '../../routes/post/-page-data.ts';
import { postForViewer } from '../../routes/post/-withheld.ts';
import { refuse } from '../problem.ts';
import { coreCursor, nextCursor, nsfwOf, present, readSite } from './_read-site.ts';

// A post and its thread as the post page reads them, for the read operations (viewerOf: the
// member view) and the moderator ones (moderatorViewerOf: core's moderator view where the caller
// moderates the community, the member view anywhere else). Core decides what is withheld.

/** One post and its body; a flagged post behind its gate for this account and choice is not found, as a list leaves it out. */
export async function postAnswer(id: Uuid, query: typeof NsfwQuery.infer, viewer: NonNullable<Viewer>): Promise<typeof PostDetail.infer> {
  const page = await readPost(id, viewer, undefined, nsfwOf(query));
  if (!page || page.gate !== 'none') return refuse('target.not_found');
  const site = await readSite();
  const { view } = page;
  return present({
    ...site.post(postForViewer(page, viewer.actorId)),
    body: site.body(page.body, { kind: 'post', id: view.id, apId: view.apId }, view.id),
  });
}

/**
 * A page of the post's thread, or of the replies under `rootId`, with the post it is under. Not
 * found where the page sends no thread: behind the gate, or under a post removed for this viewer.
 */
export async function threadAnswer(id: Uuid, query: typeof ThreadQuery.infer, viewer: NonNullable<Viewer>, rootId?: Uuid) {
  const page = await readPost(id, viewer, undefined, nsfwOf(query));
  if (!page || !threadVisible(page)) return refuse('target.not_found');
  const thread = await readThread(page.view.id, viewer, {
    sort: query.sort ?? defaultThreadSort,
    after: coreCursor(query.cursor) ?? null,
    ...(rootId && { rootId }),
  });
  if (!thread) return refuse('target.not_found');
  const site = await readSite();
  const items: Comment[] = thread.comments.map((comment) => site.comment(comment, page.moderator));
  return { page, site, items, nextCursor: nextCursor(thread.next) };
}
