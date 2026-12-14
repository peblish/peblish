import { deletePostAs } from '@peblish/core/posts/actions';
import { Id } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/posts/{id}',
  scope: 'posts:write',
  summary: "Delete one's own post. Its comments stay, under a post that shows as deleted; it can be restored.",
  params: type({ '+': 'reject', id: Id }),
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await deletePostAs(caller.principal, params.id));
  },
});
