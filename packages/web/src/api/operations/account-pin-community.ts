import { pinCommunityAs } from '@peblish/core/pins/pins';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/account/pins/{id}',
  scope: 'account:write',
  summary:
    "Pins a community the account follows (or asked to join) at the end of its sidebar's order; pinning a pinned one changes nothing.",
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await pinCommunityAs(caller.principal, { communityId: params.id }));
  },
});
