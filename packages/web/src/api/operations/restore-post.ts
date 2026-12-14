import { restorePostAs } from '@peblish/core/posts/actions';
import { PostDetail } from '@peblish/schema/api/posts';
import { Id } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { writtenPost } from './_write-posts.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/posts/{id}/restore',
  scope: 'posts:write',
  summary: "Restore one's own deleted post (not one a moderator removed).",
  params: type({ '+': 'reject', id: Id }),
  response: PostDetail,
  handle: async ({ caller, params }) => {
    unwrap(await restorePostAs(caller.principal, params.id));
    return writtenPost(caller, params.id);
  },
});
