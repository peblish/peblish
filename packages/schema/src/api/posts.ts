import { type } from 'arktype';
import { CommunityRef, PersonRef } from './refs.ts';
import { Id, Timestamp } from './wire.ts';

// Posts as the read operations answer them: what the website shows the token's account, no more.
// Who else voted, saves, follows and blocks are not here (votes are counts and the caller's own).
//
// Absent values are left out: an optional key the answer has no value for is omitted, never null
// (as PersonRef's displayName is). Booleans and counts are always present; a list's nextCursor is
// the one null, on its last page (wire.ts Page).

/** An author's standing beside their name: a site admin, or a moderator of the community. */
export const AuthorRole = type("'admin' | 'moderator'");

/**
 * A post's or comment's text: the Markdown source where there is one (remote content may arrive
 * as HTML only), and the HTML the site's own sanitising renderer made of it, as the page prints it.
 * Images in the HTML are the site's own paths or its media proxy, root-relative.
 */
export const Body = type({ 'markdown?': 'string', html: 'string' });
export type Body = typeof Body.infer;

/** A feed's, a community's or a person's post. */
export const Post = type({
  id: Id,
  /** The object's address on its home server; left out where the post is withheld. */
  'apId?': 'string',
  community: CommunityRef,
  /** Left out where the post is deleted or removed and the caller is neither its author nor staff of its community. */
  'author?': PersonRef,
  'authorRole?': AuthorRole,
  /** Empty while the post is withheld (deleted, or removed for this caller). */
  title: 'string',
  /** The link the post shares. */
  'url?': 'string',
  /** Absolute addresses as the site serves them (its own media, or its proxy); left out where the site would load none. */
  'thumbnail?': 'string',
  /** An image post's picture. */
  'image?': 'string',
  /** Plain text from the start of the body. */
  'excerpt?': 'string',
  /** The flags the website covers a post's pictures and text by (the post's own or its community's). */
  sensitive: 'boolean',
  nsfl: 'boolean',
  locked: 'boolean',
  /** Pinned at the top of its community. */
  featured: 'boolean',
  /** Pinned at the top of this site's front page (Home and Local) by an admin. */
  featuredLocal: 'boolean',
  deleted: 'boolean',
  removed: 'boolean',
  publishedAt: Timestamp,
  'editedAt?': Timestamp,
  upvotes: 'number.integer >= 0',
  downvotes: 'number.integer >= 0',
  /** The caller's own vote. */
  myVote: '-1 | 0 | 1',
  commentCount: 'number.integer >= 0',
  /** The discussion's address on this server; left out where the post is withheld. */
  'permalink?': 'string',
});
export type Post = typeof Post.infer;

/** One post by id: a list's post and its body. */
export const PostDetail = Post.merge({ 'body?': Body });
export type PostDetail = typeof PostDetail.infer;

/** The sorts of a post list and the windows of Top, as the website offers them. */
export const PostSort = type("'hot' | 'new' | 'old' | 'top'");
export const TopPeriod = type("'1h' | '6h' | '12h' | 'day' | 'week' | 'month' | 'year' | 'all'");

/** A post list's own query fields, beside listQuery: the sort, and Top's window (ignored by the other sorts). */
export const postListQuery = { 'sort?': PostSort, 'period?': TopPeriod } as const;
