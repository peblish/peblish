import { type } from 'arktype';
import { AuthorRole, Body } from './posts.ts';
import { CommunityRef, PersonRef } from './refs.ts';
import { Id, nsfwQuery, Page, Timestamp } from './wire.ts';

// Comments as the read operations answer them (posts.ts states the rules for absent values).

export const Comment = type({
  id: Id,
  /** Left out where the comment is withheld (deleted or removed, and the caller is not staff of its community). */
  'apId?': 'string',
  postId: Id,
  /** Left out for a top-level comment. */
  'parentId?': Id,
  /** 0 for a top-level comment (or the comment a comment's own page starts from). */
  depth: 'number.integer >= 0',
  'author?': PersonRef,
  'authorRole?': AuthorRole,
  /** Left out for a withheld comment, and for one by someone the caller blocks (`blocked`). */
  'body?': Body,
  deleted: 'boolean',
  removed: 'boolean',
  /** The caller blocks the author or their instance: the comment keeps its place without its text. */
  blocked: 'boolean',
  publishedAt: Timestamp,
  'editedAt?': Timestamp,
  upvotes: 'number.integer >= 0',
  downvotes: 'number.integer >= 0',
  myVote: '-1 | 0 | 1',
  /** Every comment under this one, listed in this answer or not. */
  replyCount: 'number.integer >= 0',
  'permalink?': 'string',
});
export type Comment = typeof Comment.infer;

/** The orders of a thread's siblings. */
export const ThreadSort = type("'hot' | 'top' | 'new' | 'old'");

/**
 * A thread page's query. The thread is read as the post page reads it: a page of top-level
 * comments (or of a comment's replies) in the sort's order, each with its first replies, to a
 * fixed depth, depth first. The page size is the site's own, so there is no `limit`.
 */
export const ThreadQuery = type({ '+': 'reject', 'cursor?': '0 < string <= 512', 'sort?': ThreadSort, ...nsfwQuery });

/** One comment's own page: the post it is under, the comment (first item), and its replies. */
export const CommentContext = Page(Comment).merge({ post: { id: Id, title: 'string', community: CommunityRef } });

/** A person's comment: the comment and where it was said. */
export const PersonComment = Comment.merge({ post: { id: Id, title: 'string' }, community: CommunityRef });
export type PersonComment = typeof PersonComment.infer;
