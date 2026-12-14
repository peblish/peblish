import { type } from 'arktype';
import { Id } from './wire.ts';

// What a member sends to write a comment. The bound here is plain data; the operation holds the
// body to core's exact rule (characters, not UTF-16 units) before core runs, so bad input is a 422.

/** Not blank, and at most 10,000 characters: the bound here is the raw string's UTF-16 length. */
const Markdown = type('string <= 20000').and(/\S/).describe('Markdown, not blank, at most 10,000 characters');

/** A comment on the post, or a reply to `parentId`, one of its comments. */
export const NewComment = type({ '+': 'reject', body: Markdown, 'parentId?': Id });
export type NewComment = typeof NewComment.infer;

/** An edit replaces the body. */
export const CommentEdit = type({ '+': 'reject', body: Markdown });
export type CommentEdit = typeof CommentEdit.infer;
