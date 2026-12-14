import type { ThreadComment } from '@peblish/core/comments/read';
import { hideNsfw, showNsfw, type NsfwChoice } from '@peblish/core/communities/gate';
import { localHandles } from '@peblish/core/identity/handles';
import type { ImageContent } from '@peblish/core/media/image-src';
import type { PostBody, Viewer } from '@peblish/core/posts/read';
import type { Comment } from '@peblish/schema/api/comments';
import type { Body, Post } from '@peblish/schema/api/posts';
import type { CommunityRef, PersonRef } from '@peblish/schema/api/refs';
import type { ActorRef, PostView } from '@peblish/schema/views';
import { type } from 'arktype';
import { postMedia } from '../../routes/post/-page-data.ts';
import { commentForViewer, isWithheld } from '../../routes/post/-withheld.ts';
import { createMarkdownRenderer, type MarkdownRenderer } from '../../server/markdown.ts';
import { decodeCursor, encodeCursor } from '../list.ts';
import type { ApiCaller } from '../operation.ts';

// What the read operations share: the caller as core's viewer, the caller's NSFW choice, and one
// request's view of the site (its host for handles, its origin for media, the pages' own Markdown
// renderer) with the mapping of core's views to the API's shapes.

/**
 * The caller as core's read functions take a viewer: the account, as a plain user (callerFor),
 * and as a member who moderates nothing (asMember), so `read` never carries the moderator view of
 * removed content, whatever the account moderates.
 */
export const viewerOf = (caller: ApiCaller): NonNullable<Viewer> => ({
  actorId: caller.principal.actorId,
  siteRole: caller.principal.siteRole,
  asMember: true,
});

/** The caller with the moderator view where they moderate the content's community: the mod:read operations' viewer. */
export const moderatorViewerOf = (caller: ApiCaller): NonNullable<Viewer> => ({ ...viewerOf(caller), asMember: false });

/**
 * The `nsfw` query field (wire.ts nsfwQuery) as the Hide NSFW choice a browser's cookies give
 * core: Show always when true, else hide. Core's gate (communities/gate.ts gateOf) still asks
 * for the account's 16+ declaration, exactly as on the website, so true alone opens nothing.
 */
export const nsfwOf = (query: { nsfw?: boolean }): NsfwChoice => (query.nsfw ? showNsfw : hideNsfw);

/** Without undefined values, so an absent one is an omitted key (posts.ts). */
export const present = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null)) as {
    [K in keyof T]: Exclude<T[K], null>;
  };

const CoreCursor = type('0 < string <= 2048');
/** The cursor of a read that pages itself in core, carried inside the API's own (list.ts): a bad one is a 422. */
export const coreCursor = (cursor: string | undefined): string | undefined => decodeCursor(CoreCursor, cursor) ?? undefined;
/** Core's next cursor as the API's nextCursor. */
export const nextCursor = (next: string | null): string | null => (next === null ? null : encodeCursor(next));

export type Site = Awaited<ReturnType<typeof readSite>>;

export async function readSite(renderer?: MarkdownRenderer) {
  const [{ origin, host }, markdown] = await Promise.all([localHandles(), renderer ?? createMarkdownRenderer()]);
  /** core's handle is the bare name for a local actor; the API's is always name@host. */
  const handleOf = (actor: ActorRef) => (actor.local ? `${actor.handle}@${host}` : actor.handle);
  /** An address the renderer allowed (own path or signed proxy path), made absolute. */
  const absolute = (src: string | null | undefined) => (src ? new URL(src, origin).href : undefined);
  const person = (actor: ActorRef): PersonRef =>
    present({ id: actor.id, handle: handleOf(actor), displayName: actor.displayName ?? undefined, local: actor.local });
  const community = (actor: ActorRef): CommunityRef => ({
    id: actor.id,
    handle: handleOf(actor),
    title: actor.displayName ?? actor.name,
    local: actor.local,
  });
  /** A body through the pages' renderer: Markdown rendered, remote HTML sanitised, images signed for `content`. */
  const body = (source: PostBody | null, content: ImageContent, idPrefix?: string): Body | undefined => {
    if (!source) return undefined;
    if (source.kind === 'markdown')
      return { markdown: source.source, html: markdown.render(source.source, { content, ...(idPrefix && { idPrefix }) }).html };
    return { html: markdown.sanitize(source.html, { baseUrl: source.baseUrl, content }).html };
  };
  /** A post view as the API answers it; the view already went through the page's withholding (-withheld.ts). */
  const post = (view: PostView): Post => {
    const { thumbnail, image } = postMedia(view, markdown);
    const withheld = isWithheld(view.author);
    return present({
      id: view.id,
      apId: view.apId || undefined,
      community: community(view.community),
      author: withheld ? undefined : person(view.author),
      authorRole: view.authorBadge ?? undefined,
      title: view.title,
      url: view.url ?? undefined,
      thumbnail: absolute(thumbnail),
      image: absolute(image),
      excerpt: view.excerpt ?? undefined,
      sensitive: view.sensitive,
      nsfl: view.nsfl,
      locked: view.locked,
      featured: view.featured,
      featuredLocal: view.featuredLocal,
      deleted: view.deleted,
      removed: view.removed,
      publishedAt: view.publishedAt,
      editedAt: view.editedAt ?? undefined,
      upvotes: view.counts.upvotes,
      downvotes: view.counts.downvotes,
      myVote: view.myVote,
      commentCount: view.counts.comments,
      permalink: view.permalink,
    });
  };
  /** A comment as its thread sends it (commentForViewer): a tombstone without its author, address or text, but to the community's staff. */
  const comment = ({ view, body: text }: Pick<ThreadComment, 'view' | 'body'>, moderator: boolean): Comment => {
    const shown = commentForViewer(view, moderator);
    const withheld = isWithheld(shown.author);
    return present({
      id: view.id,
      apId: shown.apId || undefined,
      postId: view.postId,
      parentId: view.parentId ?? undefined,
      depth: view.depth,
      author: withheld ? undefined : person(shown.author),
      authorRole: shown.authorBadge ?? undefined,
      body: withheld ? undefined : body(text, { kind: 'comment', id: view.id, apId: view.apId }, view.id),
      deleted: view.deleted,
      removed: view.removed,
      blocked: view.blocked === true,
      publishedAt: view.publishedAt,
      editedAt: view.editedAt ?? undefined,
      upvotes: view.counts.upvotes,
      downvotes: view.counts.downvotes,
      myVote: view.myVote,
      replyCount: view.counts.comments,
      permalink: view.permalink,
    });
  };
  return { origin, host, renderer: markdown, absolute, person, community, body, post, comment };
}
