import { leaveCommunityAs } from '@peblish/core/directory/follow';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/follows/{id}',
  scope: 'account:write',
  summary:
    'Leaves a community, or cancels a pending join; a remote community is told. Leaving one not joined changes nothing; a community that is not there is not found.',
  params: TargetParams,
  status: 204,
  // Core answers a community that is there but not joined as left, and one that is not there as target.not_found.
  handle: async ({ caller, params }) => {
    unwrap(await leaveCommunityAs(caller.principal, params.id));
  },
});
