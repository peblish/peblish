import { watchThreadAs } from '@peblish/core/watches/watches';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/account/watches/posts/{id}',
  scope: 'account:write',
  summary: "Follows a post's thread: each new comment in it comes to the account's notifications. Following twice changes nothing.",
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await watchThreadAs(caller.principal, { postId: params.id }));
  },
});
