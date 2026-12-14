import { removeBlockAs } from '@peblish/core/blocks/actions';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/blocks/communities/{id}',
  scope: 'account:write',
  summary: "Lifts the account's block of a community; lifting one that is not there changes nothing.",
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await removeBlockAs(caller.principal, { kind: 'community', actorId: params.id }));
  },
});
