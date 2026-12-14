import { pageSiteBans } from '@peblish/core/bans/read';
import { localHandles } from '@peblish/core/identity/handles';
import { SiteBanList } from '@peblish/schema/api/admin-bans';
import { ListQuery } from '@peblish/schema/api/wire';
import { pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { siteBan } from './_admin-bans.ts';
import { positionOf } from './_mod.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/bans',
  scope: 'admin:read',
  summary: 'The site bans in force, newest first, a page at a time.',
  query: ListQuery,
  response: SiteBanList,
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const position = positionOf(query.cursor);
    const after = position && { at: position.at, actorId: position.id };
    const [listed, { host }] = await Promise.all([pageSiteBans(caller.principal, { after, limit }), localHandles()]);
    const page = pageOf(unwrap(listed).bans, limit, (ban) => ({ at: ban.position.at, id: ban.position.actorId }));
    return { items: page.items.map((row) => siteBan(row, host)), nextCursor: page.nextCursor };
  },
});
