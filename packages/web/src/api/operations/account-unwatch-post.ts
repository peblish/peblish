import { unwatchThreadAs } from '@peblish/core/watches/watches';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/watches/posts/{id}',
  scope: 'account:write',
  summary: "Stops following a post's thread; one not followed changes nothing.",
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await unwatchThreadAs(caller.principal, { postId: params.id }));
  },
});
