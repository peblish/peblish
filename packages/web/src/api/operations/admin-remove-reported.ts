import { removeFromReportAs } from '@peblish/core/reports/actions';
import { RemoveReportedBody, ReportActionResult, ReportGroupParams } from '@peblish/schema/api/admin-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { groupKey } from './_admin-reports.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/reports/{audience}/{kind}/{id}/remove',
  scope: 'admin:reports',
  summary: 'Remove the reported post or comment with a statement of reasons, and resolve its reports as removed.',
  params: ReportGroupParams,
  body: RemoveReportedBody,
  response: ReportActionResult,
  handle: async ({ caller, params, body }) => {
    const { count } = unwrap(
      await removeFromReportAs(caller.principal, groupKey(params), { rule: body.rule, explanation: body.explanation.trim() }),
    );
    return { count };
  },
});
