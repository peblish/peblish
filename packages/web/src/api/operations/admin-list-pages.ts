import { localHandles } from '@peblish/core/identity/handles';
import { listPages } from '@peblish/core/pages/read';
import { PageList } from '@peblish/schema/api/admin-pages';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { pageSummary } from './_admin-pages.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/pages',
  scope: 'admin:read',
  summary: "The instance's pages in each language, with where each stands.",
  response: PageList,
  handle: async ({ caller }) => {
    const [listed, { host }] = await Promise.all([listPages(caller.principal), localHandles()]);
    return { items: unwrap(listed).pages.map((row) => pageSummary(row, host)) };
  },
});
