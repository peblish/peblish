import { localHandles } from '@peblish/core/identity/handles';
import { readQueueByCommunity } from '@peblish/core/reports/groups';
import { ReportQueue, ReportQueueQuery } from '@peblish/schema/api/admin-reports';
import { type } from 'arktype';
import { decodeCursor, encodeCursor } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { reportGroup } from './_admin-reports.ts';

// Core pages the queue itself (a fixed page size), so this list takes a cursor and no limit.
export const operation = defineOperation({
  method: 'GET',
  path: '/admin/reports',
  scope: 'admin:read',
  summary: 'The site-wide report queue under one tab, by group, optionally for one community.',
  query: ReportQueueQuery,
  response: ReportQueue,
  handle: async ({ caller, query }) => {
    const tab = query.tab ?? 'open';
    const sort = query.sort ?? (tab === 'resolved' || tab === 'dismissed' ? 'newest' : 'oldest');
    const cursor = decodeCursor(type('string'), query.cursor) ?? undefined;
    const [queue, { host }] = await Promise.all([
      readQueueByCommunity(caller.principal, { tab, sort, community: query.community, cursor }),
      localHandles(),
    ]);
    const { groups, next } = unwrap(queue);
    return {
      items: groups.flatMap((filed) => filed.rows.map((group) => reportGroup(group, filed.community, host))),
      nextCursor: next === null ? null : encodeCursor(next),
    };
  },
});
