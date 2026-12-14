import { unpinCommunityAs } from '@peblish/core/pins/pins';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/pins/{id}',
  scope: 'account:write',
  summary: 'Unpins a community; the pins after it move up one. Unpinning one not pinned changes nothing.',
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await unpinCommunityAs(caller.principal, { communityId: params.id }));
  },
});
