import { removeFromReportAs } from '@peblish/core/reports/actions';
import { RemoveReportedBody, ReportParams, ReportsDone } from '@peblish/schema/api/mod-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/reports/{kind}/{id}/remove',
  scope: 'mod:write',
  summary:
    "Remove a reported post or comment for breaking a community rule and resolve its reports; the rule and explanation become the statement of reasons (the community's moderators).",
  params: ReportParams,
  body: RemoveReportedBody,
  response: ReportsDone,
  handle: async ({ caller, params, body }) => {
    const key = { target: { kind: params.kind, id: params.id }, audience: 'moderators' } as const;
    const { count } = unwrap(await removeFromReportAs(caller.principal, key, { rule: body.rule, explanation: body.explanation }));
    return { count };
  },
});
