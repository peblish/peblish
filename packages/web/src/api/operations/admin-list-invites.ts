import { pageInvites } from '@peblish/core/registration/invites';
import { InviteList } from '@peblish/schema/api/admin-registration';
import { ListQuery } from '@peblish/schema/api/wire';
import { pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { invite } from './_admin-invites.ts';
import { positionOf } from './_mod.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/invites',
  scope: 'admin:read',
  summary: 'The invites, newest first, a page at a time, with who used each. Codes are never listed.',
  query: ListQuery,
  response: InviteList,
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const after = positionOf(query.cursor);
    const page = pageOf(unwrap(await pageInvites(caller.principal, { after, limit })).invites, limit, (row) => row.position);
    return { items: page.items.map(invite), nextCursor: page.nextCursor };
  },
});
