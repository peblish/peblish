import { Comment, ThreadQuery } from '@peblish/schema/api/comments';
import { Id, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { threadAnswer } from './_read-posts.ts';
import { moderatorViewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/mod/posts/{id}/comments',
  scope: 'mod:read',
  summary:
    "A post's comment thread as GET /posts/{id}/comments answers it, under a removed post too and with removed comments' authors where the caller moderates its community; anywhere else exactly the member view (a removed post's thread is not found).",
  params: type({ '+': 'reject', id: Id }),
  query: ThreadQuery,
  response: Page(Comment),
  handle: async ({ params, query, caller }) => {
    const { items, nextCursor } = await threadAnswer(params.id, query, moderatorViewerOf(caller));
    return { items, nextCursor };
  },
});
