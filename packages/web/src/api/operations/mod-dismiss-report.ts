import { resolveReportsAs } from '@peblish/core/reports/actions';
import { ReportParams, ReportsDone, ResolveBody } from '@peblish/schema/api/mod-reports';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/reports/{kind}/{id}/dismiss',
  scope: 'mod:write',
  summary: "Dismiss a reported item's open reports, with an optional note (the community's moderators).",
  params: ReportParams,
  body: ResolveBody,
  response: ReportsDone,
  handle: async ({ caller, params, body }) => {
    const key = { target: { kind: params.kind, id: params.id }, audience: 'moderators' } as const;
    const { count } = unwrap(await resolveReportsAs(caller.principal, key, { resolution: 'dismissed', note: body.note?.trim() || null }));
    return { count };
  },
});
