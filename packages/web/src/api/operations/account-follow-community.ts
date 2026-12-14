import { joinCommunityAs } from '@peblish/core/directory/follow';
import { Follow, TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/account/follows/{id}',
  scope: 'account:write',
  summary:
    'Joins a community: accepted at once for a local one, pending until a remote one accepts. Joining twice changes nothing. A ban from the community is refused.',
  params: TargetParams,
  response: Follow,
  handle: async ({ caller, params }) => {
    const { state } = unwrap(await joinCommunityAs(caller.principal, params.id));
    return { state };
  },
});
