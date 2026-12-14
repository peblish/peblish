import { readQueue } from '@peblish/core/reports/read';
import { ReportPage, ReportsQuery } from '@peblish/schema/api/mod-reports';
import { type } from 'arktype';
import { decodeCursor, encodeCursor, pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { refMaker } from './_mod.ts';
import { reportGroupOf, reportViewer } from './_mod-reports.ts';

/** How many groups came before the page. */
const Position = type({ offset: '0 <= number.integer <= 100000' });

export const operation = defineOperation({
  method: 'GET',
  path: '/mod/reports',
  scope: 'mod:read',
  summary: 'The report queue of the communities the caller moderates: one group per reported post, comment or person.',
  query: ReportsQuery,
  response: ReportPage,
  handle: async ({ caller, query }) => {
    const tab = query.tab ?? 'open';
    const sort = query.sort ?? (tab === 'resolved' || tab === 'dismissed' ? 'newest' : 'oldest');
    const limit = pageLimit(query);
    const offset = decodeCursor(Position, query.cursor)?.offset ?? 0;
    const page = unwrap(
      await readQueue(reportViewer(caller), {
        tab,
        sort,
        limit,
        cursor: String(offset),
        ...(query.communityId && { communityId: query.communityId }),
      }),
    );
    const refs = await refMaker();
    return {
      items: page.groups.map((group) => reportGroupOf(group, refs)),
      nextCursor: page.next === null ? null : encodeCursor({ offset: offset + limit }),
    };
  },
});
