import { blocksPage } from '@peblish/core/blocks/actions';
import { BlockedPerson } from '@peblish/schema/api/account';
import { ListQuery, Page } from '@peblish/schema/api/wire';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { pageOfPositions, positionOf, refMaker } from './_account.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/account/blocks/people',
  scope: 'account:read',
  summary: 'The people the account blocks, newest block first; deleted ones stay listed so they can be unblocked.',
  query: ListQuery,
  response: Page(BlockedPerson),
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const after = positionOf(query.cursor);
    const [rows, refs] = await Promise.all([blocksPage(caller.principal.actorId, 'person', { after, limit }), refMaker()]);
    return pageOfPositions(rows, limit, (row) => ({ person: refs.person(row.actor), blockedAt: row.blockedAt }));
  },
});
