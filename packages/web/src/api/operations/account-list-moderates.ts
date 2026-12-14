import { moderatingPage } from '@peblish/core/profiles/own';
import { ModeratedCommunity } from '@peblish/schema/api/account';
import { ListQuery, Page } from '@peblish/schema/api/wire';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { pageOfPositions, positionOf, refMaker } from './_account.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/account/moderates',
  scope: 'account:read',
  summary: 'The open communities the account owns or moderates now, newest role first, with its role in each.',
  query: ListQuery,
  response: Page(ModeratedCommunity),
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const after = positionOf(query.cursor);
    const [{ rows }, refs] = await Promise.all([moderatingPage(caller.principal, { after, limit }).then(unwrap), refMaker()]);
    return pageOfPositions(rows, limit, (row) => ({ community: refs.community(row.community), role: row.role, since: row.since }));
  },
});
