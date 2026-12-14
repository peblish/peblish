import { instanceBlocksPage } from '@peblish/core/blocks/actions';
import { BlockedInstance } from '@peblish/schema/api/account';
import { ListQuery, Page } from '@peblish/schema/api/wire';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { pageOfPositions, positionOf } from './_account.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/account/blocks/instances',
  scope: 'account:read',
  summary: 'The instances the account blocks, newest block first, each with the people and communities held here that the block hides.',
  query: ListQuery,
  response: Page(BlockedInstance),
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const rows = await instanceBlocksPage(caller.principal.actorId, { after: positionOf(query.cursor), limit });
    return pageOfPositions(rows, limit, (row) => ({
      host: row.domain,
      blockedAt: row.blockedAt,
      people: row.people,
      communities: row.communities,
    }));
  },
});
