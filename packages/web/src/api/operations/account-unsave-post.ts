import { unsavePostAs } from '@peblish/core/saves/saves';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/saved/posts/{id}',
  scope: 'account:write',
  summary: "Removes the account's save of a post; unsaving a post not saved changes nothing.",
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await unsavePostAs(caller.principal, { postId: params.id }));
  },
});
