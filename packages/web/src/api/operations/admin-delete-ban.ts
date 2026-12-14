import { siteUnbanAs } from '@peblish/core/bans/service';
import { SiteBanParams, SiteUnbanBody } from '@peblish/schema/api/admin-bans';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/admin/bans/{person}',
  scope: 'admin:bans',
  summary: "Lift a person's site ban, with an optional reason in the body (no body is needed).",
  params: SiteBanParams,
  body: SiteUnbanBody,
  status: 204,
  handle: async ({ caller, params, body }) => {
    unwrap(await siteUnbanAs(caller.principal, params.person, modInput({ reason: body.reason, public: body.public ?? false })));
  },
});
