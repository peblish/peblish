import { followsPage } from '@peblish/core/follows/read';
import { FollowedCommunity } from '@peblish/schema/api/account';
import { ListQuery, Page } from '@peblish/schema/api/wire';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { pageOfPositions, positionOf, refMaker } from './_account.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/account/follows',
  scope: 'account:read',
  summary:
    'The communities the account joined or asked to join, newest first, as its sidebar lists them: none closed, age-gated before its 16+ declaration, or blocked.',
  query: ListQuery,
  response: Page(FollowedCommunity),
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const after = positionOf(query.cursor);
    const [rows, refs] = await Promise.all([followsPage(caller.principal.actorId, { after, limit }), refMaker()]);
    return pageOfPositions(rows, limit, (row) => ({
      community: refs.community(row.community),
      state: row.state,
      followedAt: row.followedAt,
    }));
  },
});
