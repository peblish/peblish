import { publicInstances } from '@peblish/core/peers/public';
import { Instance } from '@peblish/schema/api/instances';
import { ListQuery, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { decodeCursor, pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { present } from './_read-site.ts';

/** The last host of the previous page; core lists them by host. */
const Cursor = type({ after: 'string' });

export const operation = defineOperation({
  method: 'GET',
  path: '/instances',
  scope: 'read',
  summary: 'The servers this one federates with, as the Instances page lists them, by host.',
  query: ListQuery,
  response: Page(Instance),
  handle: async ({ query }) => {
    const after = decodeCursor(Cursor, query.cursor)?.after;
    const limit = pageLimit(query);
    const all = await publicInstances();
    // After the previous page's last host; one gone since, by the next host (the database's order may not be JavaScript's).
    const at = after === undefined ? -1 : all.findIndex((row) => row.domain === after);
    const start = after === undefined ? 0 : at >= 0 ? at + 1 : all.filter((row) => row.domain < after).length;
    const rows = all.slice(start, start + limit + 1).map((row) => present({ host: row.domain, software: row.software ?? undefined }));
    return pageOf(rows, limit, (row) => ({ after: row.host }));
  },
});
