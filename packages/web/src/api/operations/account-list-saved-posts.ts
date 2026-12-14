import { isSavedCursor, readSaved } from '@peblish/core/saves/read';
import { SavedPost, SavedQuery } from '@peblish/schema/api/account';
import { Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { decodeCursor, pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { nextCursor, readSite, viewerOf } from './_read-site.ts';

/** Core's own cursor, carried inside the API's; one core would not take back is a 422. */
const SavedCursor = type('0 < string <= 200').narrow((text, ctx) => isSavedCursor(text) || ctx.mustBe('a cursor from an earlier page'));

export const operation = defineOperation({
  method: 'GET',
  path: '/account/saved/posts',
  scope: 'account:read',
  summary:
    "The account's saved posts, newest save first, as its Saved page lists them (none removed, deleted, blocked or closed since). Flagged posts only with nsfw=true and the account's 16+ declaration.",
  query: SavedQuery,
  response: Page(SavedPost),
  handle: async ({ caller, query }) => {
    const cursor = decodeCursor(SavedCursor, query.cursor) ?? undefined;
    const [page, site] = await Promise.all([readSaved(viewerOf(caller), { cursor, limit: pageLimit(query) }), readSite()]);
    // The Saved page shows flagged posts to a declared account; the API, as its other reads, only when asked (wire.ts nsfwQuery).
    const shown = query.nsfw ? page.items : page.items.filter((item) => !item.sensitive && !item.nsfl);
    return {
      items: shown.map(({ savedAt, ...post }) => ({ post: site.post(post), savedAt })),
      nextCursor: nextCursor(page.nextCursor),
    };
  },
});
