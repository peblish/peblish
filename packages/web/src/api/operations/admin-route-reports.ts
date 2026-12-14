import { routeReportsAs } from '@peblish/core/reports/actions';
import { ReportActionResult, ReportGroupParams, RouteReportsBody } from '@peblish/schema/api/admin-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { groupKey } from './_admin-reports.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/reports/{audience}/{kind}/{id}/route',
  scope: 'admin:reports',
  summary: 'Escalate a group of reports to the admins, or send an escalated group back to its moderators.',
  params: ReportGroupParams,
  body: RouteReportsBody,
  response: ReportActionResult,
  handle: async ({ caller, params, body }) => {
    const { count } = unwrap(await routeReportsAs(caller.principal, groupKey(params), body.to));
    return { count };
  },
});
