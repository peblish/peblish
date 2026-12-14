import { localHandles } from '@peblish/core/identity/handles';
import { readFiledReportGroup } from '@peblish/core/reports/groups';
import { ReportGroup, ReportGroupParams, ReportGroupQuery } from '@peblish/schema/api/admin-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { groupKey, reportGroup } from './_admin-reports.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/reports/{audience}/{kind}/{id}',
  scope: 'admin:read',
  summary: 'One group of reports under a tab (open when absent), as an item of the site-wide queue.',
  params: ReportGroupParams,
  query: ReportGroupQuery,
  response: ReportGroup,
  handle: async ({ caller, params, query }) => {
    const [read, { host }] = await Promise.all([
      readFiledReportGroup(caller.principal, { tab: query.tab ?? 'open', group: groupKey(params) }),
      localHandles(),
    ]);
    const { group, community } = unwrap(read);
    return reportGroup(group, community, host);
  },
});
