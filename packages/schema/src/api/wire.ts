import { type } from 'arktype';
import { ApiScope } from './scopes.ts';

// Shared shapes of the API's validators. Every validator is plain data (no morphs, pipes or
// narrowing predicates) so it exports with toJsonSchema; inputs reject unknown keys ('+': 'reject').
// string.url is a predicate and does not export; an address field needs a pattern of its own.

/** An instant as Date.toISOString writes it. A plain pattern, which client generators compile. */
export const Timestamp = type(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/).describe('an ISO 8601 UTC timestamp');

/**
 * An id: a UUID, as every primary key is. string.uuid's own pattern without the nil and max
 * UUIDs, so it exports as one string schema where core's Uuid exports as an anyOf of the three.
 */
export const Id = type(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-[1-8][\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/).describe('a UUID');

/** A person or community by `name@host`. */
export const Handle = type(/^[^@\s]+@[^@\s]+$/).describe('a handle, name@host');

export const SiteRole = type("'user' | 'admin'");

export const Scopes = ApiScope.array();

/** Page sizes of a list operation. */
export const listLimit = { default: 25, max: 50 } as const;

/**
 * The query fields every list operation takes, to spread into its own query:
 * `type({ '+': 'reject', ...listQuery, 'sort?': ... })`. `cursor` is opaque, from an earlier
 * page's nextCursor; `limit` defaults to 25 (web api/list.ts pageLimit, not a morph).
 */
export const listQuery = { 'cursor?': '0 < string <= 512', 'limit?': '1 <= number.integer <= 50' } as const;
export const ListQuery = type({ '+': 'reject', ...listQuery });

/**
 * The read operations' NSFW choice, the website's Hide NSFW setting as a query field: true asks
 * for content flagged sensitive or NSFL. It takes effect only for an account that declared 16+,
 * as on the website. Off (the default), flagged posts are left out of every list and refused by
 * id alike, so each id a list returns can be fetched with the same choice.
 */
export const nsfwQuery = {
  'nsfw?': type('boolean').describe('true to include content flagged sensitive or NSFL; effective only once the account declared 16+'),
} as const;
export const NsfwQuery = type({ '+': 'reject', ...nsfwQuery });

/** The answer of a list operation: a page of `item`, and the cursor of the next page (null on the last). */
export const Page = type('<item>', { items: 'item[]', nextCursor: 'string | null' });

/** One field a request got wrong: where (`body.name`, `query.limit`) and what was expected. */
export const FieldError = type({ path: 'string', message: 'string' });
export type FieldError = typeof FieldError.infer;

/** An RFC 9457 problem; `code` is the reason code, `errors` only on a 422. */
export const Problem = type({
  type: 'string',
  title: 'string',
  status: 'number.integer',
  'detail?': 'string',
  code: 'string',
  'errors?': FieldError.array(),
});
export type Problem = typeof Problem.infer;
