import { pagePeers } from '@peblish/core/peers/read';
import { PeerList } from '@peblish/schema/api/admin-peers';
import { ListQuery } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { decodeCursor, pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { peer } from './_admin-peers.ts';

/**
 * The last domain of the page before, as instances.domain holds it (a URL's host: lowercase
 * letters, digits, dots, hyphens and underscores, a port, or a bracketed IPv6 address), so
 * nothing else reaches the query.
 */
const Position = type({ after: /^[a-z0-9._:[\]-]{1,260}$/ });

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/peers',
  scope: 'admin:read',
  summary: 'Every server this one knows of, by domain, a page at a time, with its people, health and controls.',
  query: ListQuery,
  response: PeerList,
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const after = decodeCursor(Position, query.cursor)?.after ?? null;
    const { peers, trusted } = unwrap(await pagePeers(caller.principal, { after, limit }));
    const page = pageOf(peers, limit, (row) => ({ after: row.domain }));
    return { items: page.items.map((row) => peer(row, trusted)), nextCursor: page.nextCursor };
  },
});
