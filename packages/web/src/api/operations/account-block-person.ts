import { addBlockAs } from '@peblish/core/blocks/actions';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/account/blocks/people/{id}',
  scope: 'account:write',
  summary:
    'Blocks a person: their posts and comments are hidden from the account. A site admin, the account itself or a deleted person cannot be blocked. Blocking twice changes nothing.',
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await addBlockAs(caller.principal, { kind: 'person', actorId: params.id }));
  },
});
