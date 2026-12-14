import { readCommunityPage } from '@peblish/core/communities/page';
import { CommunityModerator } from '@peblish/schema/api/communities';
import { Id, listQuery, nsfwQuery, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { decodeCursor, pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { refuse } from '../problem.ts';
import { openCommunity } from './_read-communities.ts';
import { nsfwOf, present, readSite, viewerOf } from './_read-site.ts';

/** Where the last page ended in the list core reads whole. */
const Cursor = type({ at: 'number.integer >= 0' });

export const operation = defineOperation({
  method: 'GET',
  path: '/communities/{id}/moderators',
  scope: 'read',
  summary:
    "A community's moderators as its page lists them, owners first. A flagged community only with nsfw=true and the account's 16+ declaration.",
  params: type({ '+': 'reject', id: Id }),
  query: type({ '+': 'reject', ...listQuery, ...nsfwQuery }),
  response: Page(CommunityModerator),
  handle: async ({ params, query, caller }) => {
    const viewer = viewerOf(caller);
    await openCommunity(params.id, viewer, nsfwOf(query));
    const [page, site] = await Promise.all([readCommunityPage({ id: params.id }, viewer), readSite()]);
    if (!page) return refuse('target.not_found');
    const start = decodeCursor(Cursor, query.cursor)?.at ?? 0;
    const limit = pageLimit(query);
    const rows = page.moderators.slice(start, start + limit + 1).map((row) =>
      present({
        person: site.person(row.actor),
        role: row.role,
        state: row.state,
        since: row.since,
        verifiedAt: row.verifiedAt ?? undefined,
      }),
    );
    return pageOf(rows, limit, () => ({ at: start + limit }));
  },
});
