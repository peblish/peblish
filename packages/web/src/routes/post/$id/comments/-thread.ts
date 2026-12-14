import { readThread, type Thread, type ThreadComment } from '@peblish/core/comments/read';
import { parseSort, type ThreadSort } from '@peblish/core/comments/sort';
import type { PostPage, Viewer } from '@peblish/core/posts/read';
import type { Uuid } from '@peblish/schema/ids';
import type { SessionView } from '@peblish/schema/session';
import type { ActorRef, CommentView } from '@peblish/schema/views';
import { getRequest } from '@tanstack/react-start/server';
import type { MarkdownRenderer } from '../../../../server/markdown.ts';
import type { SlotViewer } from '../../../-actions/props.ts';
import { authorShown, commentForViewer } from '../../-withheld.ts';

// The thread's data for a page (server only): core's read model, with each comment's text
// rendered by the page's Markdown renderer, and what the viewer can do beside reading. The post
// page's loader (routes/post/-load.ts) and the permalink page call loadThread; the thread
// section calls it again, through a server function (-thread-fn.ts), when the sort changes.
// A tombstone, and a tombstone post through the OP badge, name their author only as
// ../-withheld.ts decides (commentForViewer, authorShown).

/** What the thread section needs, all JSON. */
export type ThreadData = {
  postId: Uuid;
  /** The post's author, for the OP badge; null where the post is a tombstone to this viewer (-withheld.ts authorShown). */
  postAuthorId: Uuid | null;
  sort: ThreadSort;
  /** The `after` this was loaded for, as the page asked for it (null for the first page): the section reloads when the address names another. */
  after: string | null;
  /** In display order. contentHtml is the rendered text, null for a tombstone. */
  comments: CommentView[];
  /** The server's clock when this was loaded: the thread counts ages from it, so hydration prints what the server did. */
  now: string;
  /** The comment a permalink page starts from. */
  focus: { id: Uuid; parentId: Uuid | null } | null;
  /** The cursor for the next page of the siblings this page lists (the top-level comments, or the replies to the focus), or null on the last. */
  next: string | null;
  /** Whether the viewer can reply, or why not. */
  reply: 'yes' | 'sign-in' | 'verify' | 'locked' | 'closed';
  /** The signed-in person, or null. */
  viewerId: Uuid | null;
  /** What the comment rows' action slots (-ui/actions/) need beside each comment; null when signed out, and then they are not drawn. */
  actions: { community: ActorRef; viewer: SlotViewer } | null;
  /** For a moderator: the removed comments, with the modlog reason. */
  removals: { id: Uuid; handle: string; reason: string | null }[];
  /** The Markdown of the viewer's own live comments on the page, by id: what their Edit opens with. */
  own: Record<Uuid, string>;
  /** The viewer's previous visit to the thread, null on a first one, and how many comments are new since (core visits.ts). */
  previousVisitAt: string | null;
  newCount: number;
};

/**
 * Whether the post's thread is shown at all: the sensitive-content gate shows the post, and a
 * post a moderator removed keeps its comments from everyone but the moderators and site admins.
 * The same rule as the post page's data.threadVisible.
 */
export const threadShown = (page: Pick<PostPage, 'gate' | 'moderator'> & { view: Pick<PostPage['view'], 'removed'> }) =>
  page.gate === 'none' && (!page.view.removed || page.moderator);

/** The `sort` of the page being requested: the document request's query. A server function called from the browser has no page query. */
export const requestedSort = (): ThreadSort => parseSort(URL.parse(getRequest().url)?.searchParams.get('sort'));

/** The `after` cursor of the page being requested, in the same way. */
export const requestedAfter = (): string | null => URL.parse(getRequest().url)?.searchParams.get('after') ?? null;

/**
 * A comment rendered for `viewerId`: its text as HTML, `mine` on the viewer's own (a tombstone of theirs too, which goes
 * without its author all the same: the flag is all it says), and the removal's reason where core gave one (its author
 * and the moderators).
 */
function render(
  renderer: MarkdownRenderer,
  { view, body, removal }: ThreadComment,
  viewerId: Uuid | null,
  moderator: boolean,
): CommentView {
  const contentHtml =
    body?.kind === 'markdown'
      ? renderer.render(body.source, { idPrefix: view.id, content: { kind: 'comment', id: view.id, apId: view.apId } }).html
      : body
        ? renderer.sanitize(body.html, { baseUrl: body.baseUrl, content: { kind: 'comment', id: view.id, apId: view.apId } }).html
        : null;
  const mine = viewerId !== null && view.author.id === viewerId;
  return { ...view, contentHtml, ...(mine && { mine }), ...(removal && (mine || moderator) && { removalReason: removal.reason }) };
}

function replyState(page: PostPage, session: { view: SessionView } | null): ThreadData['reply'] {
  // What closes the thread comes first: signing in would not help.
  if (page.view.locked) return 'locked';
  if (page.view.deleted || page.view.removed) return 'closed';
  if (!session) return 'sign-in';
  return session.view.emailVerified ? 'yes' : 'verify';
}

/**
 * The thread of the post `page` describes, or the part under `rootId`. Null when the thread is
 * not shown (the gate) or `rootId` is not a comment of this post.
 */
export async function loadThread(options: {
  page: PostPage;
  session: { view: SessionView } | null;
  renderer: MarkdownRenderer;
  sort?: ThreadSort;
  after?: string | null;
  rootId?: Uuid;
}): Promise<ThreadData | null> {
  const { page, session, renderer, sort = requestedSort(), after = requestedAfter(), rootId } = options;
  if (!threadShown(page)) return null;
  const viewer: Viewer = session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
  const thread = await readThread(page.view.id, viewer, { sort, after, rootId: rootId ?? null });
  if (!thread) return null;
  return threadData({ page, session, renderer, after, thread });
}

/** What loadThread sends for what core read: everything but the read itself, so it is tested without a database. */
export function threadData(options: {
  page: PostPage;
  session: { view: SessionView } | null;
  renderer: MarkdownRenderer;
  after: string | null;
  thread: Thread;
}): ThreadData {
  const { page, session, renderer, after, thread } = options;
  const viewer: Viewer = session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
  const viewerId = viewer?.actorId ?? null;
  return {
    postId: page.view.id,
    postAuthorId: authorShown(page, viewer?.actorId ?? null) ? page.view.author.id : null,
    sort: thread.sort,
    after,
    // A tombstone goes without its author, address and text, but to the community's staff, who act on it (restore, ban).
    comments: thread.comments.map((comment) => commentForViewer(render(renderer, comment, viewerId, page.moderator), page.moderator)),
    now: new Date().toISOString(),
    focus: thread.focus,
    next: thread.next,
    reply: replyState(page, session),
    viewerId,
    actions: viewer
      ? {
          community: page.view.community,
          viewer: { actorId: viewer.actorId, moderator: page.moderator, admin: viewer.siteRole === 'admin' },
        }
      : null,
    // Core tells a removed comment's author the reason too; the list of removals, with their authors, is the moderators'.
    removals: page.moderator
      ? thread.comments.flatMap(({ view, removal }) =>
          removal ? [{ id: view.id, handle: view.author.handle, reason: removal.reason }] : [],
        )
      : [],
    own: Object.fromEntries(
      thread.comments.flatMap(({ view, body }) =>
        viewerId !== null && view.author.id === viewerId && !view.deleted && !view.removed && body?.kind === 'markdown'
          ? [[view.id, body.source]]
          : [],
      ),
    ),
    previousVisitAt: thread.previousVisitAt,
    newCount: thread.newCount,
  };
}
