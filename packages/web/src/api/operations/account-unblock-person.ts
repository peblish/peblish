import { removeBlockAs } from '@peblish/core/blocks/actions';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/blocks/people/{id}',
  scope: 'account:write',
  summary: "Lifts the account's block of a person; lifting one that is not there changes nothing.",
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await removeBlockAs(caller.principal, { kind: 'person', actorId: params.id }));
  },
});
