import { resolveReportsAs } from '@peblish/core/reports/actions';
import { ReportActionResult, ReportGroupParams, ResolveReportsBody } from '@peblish/schema/api/admin-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { groupKey } from './_admin-reports.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/reports/{audience}/{kind}/{id}/resolve',
  scope: 'admin:reports',
  summary: 'Resolve or dismiss a group of reports, with an optional note.',
  params: ReportGroupParams,
  body: ResolveReportsBody,
  response: ReportActionResult,
  handle: async ({ caller, params, body }) => {
    const { count } = unwrap(
      await resolveReportsAs(caller.principal, groupKey(params), { resolution: body.resolution, note: body.note?.trim() || null }),
    );
    return { count };
  },
});
