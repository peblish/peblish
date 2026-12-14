import { routeReportsAs } from '@peblish/core/reports/actions';
import { ReportParams, ReportsDone } from '@peblish/schema/api/mod-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/reports/{kind}/{id}/escalate',
  scope: 'mod:write',
  summary: "Send a reported item's open reports on to the site admins (the community's moderators).",
  params: ReportParams,
  response: ReportsDone,
  handle: async ({ caller, params }) => {
    const key = { target: { kind: params.kind, id: params.id }, audience: 'moderators' } as const;
    const { count } = unwrap(await routeReportsAs(caller.principal, key, 'admins'));
    return { count };
  },
});
