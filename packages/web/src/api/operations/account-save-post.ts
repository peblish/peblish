import { savePostAs } from '@peblish/core/saves/saves';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/account/saved/posts/{id}',
  scope: 'account:write',
  summary: 'Saves a post for the account; saving a saved post changes nothing.',
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await savePostAs(caller.principal, { postId: params.id }));
  },
});
