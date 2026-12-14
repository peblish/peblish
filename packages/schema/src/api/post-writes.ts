import { type } from 'arktype';
import { markdownMaxLength } from '../markdown.ts';
import { Id } from './wire.ts';

// What a member sends to write a post: a text post or a link post, as the composer offers them
// (no image posts until uploads have a path of their own). The bounds here are plain data; the
// operation holds the input to core's exact rules (a title counted in characters once its
// whitespace is one space, an address without credentials) before anything runs, so bad input is
// a 422. The preview's picture and media type are never sent: the server fetches its own.

/** At most 200 characters once each run of whitespace is one space; the bound here is the raw string's. */
const Title = type('string <= 800').and(/\S/).describe('a title, at most 200 characters once each run of whitespace is one space');

/** An http or https address, at most 2000 characters, with no user name or password in it. */
const Link = type('string <= 2000')
  .and(/^[Hh][Tt][Tt][Pp][Ss]?:\/\//)
  .describe('an http or https address without credentials, at most 2000 characters');

const Markdown = type(`string <= ${markdownMaxLength}`).describe(`Markdown, at most ${markdownMaxLength} characters`);

const Sensitive = type('boolean').describe("true to mark the post sensitive (NSFW); a sensitive community's posts are always marked");

/** A text post: a title and an optional Markdown body. */
export const NewTextPost = type({ '+': 'reject', communityId: Id, title: Title, 'body?': Markdown, 'sensitive?': Sensitive });

/** A link post: the address, and a title that defaults to the linked page's. It takes no body. */
export const NewLinkPost = type({ '+': 'reject', communityId: Id, 'title?': Title, url: Link, 'sensitive?': Sensitive });

export const NewPost = NewTextPost.or(NewLinkPost);
export type NewPost = typeof NewPost.infer;

/**
 * An edit: only the fields sent change. A post keeps its kind: a text post takes no `url`, and a
 * link post keeps one and takes no `body` (core refuses post.kind_fixed). A link post's new
 * address gets that page's preview.
 */
export const PostEdit = type({ '+': 'reject', 'title?': Title, 'body?': Markdown, 'url?': Link, 'sensitive?': Sensitive });
export type PostEdit = typeof PostEdit.infer;
