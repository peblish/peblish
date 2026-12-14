import { readReportGroup } from '@peblish/core/reports/read';
import { ReportGroup, ReportParams, ReportQuery } from '@peblish/schema/api/mod-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { refMaker } from './_mod.ts';
import { reportGroupOf, reportViewer } from './_mod-reports.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/mod/reports/{kind}/{id}',
  scope: 'mod:read',
  summary: "One reported post, comment or person: its group of reports under a tab (open when absent), as the caller's queue shows it.",
  params: ReportParams,
  query: ReportQuery,
  response: ReportGroup,
  handle: async ({ caller, params, query }) => {
    const group = { target: { kind: params.kind, id: params.id }, audience: query.audience ?? 'moderators' } as const;
    const read = unwrap(await readReportGroup(reportViewer(caller), { tab: query.tab ?? 'open', group }));
    return reportGroupOf(read.group, await refMaker());
  },
});
