import { createCommentAs } from '@peblish/core/comments/actions';
import { NewComment as CoreComment } from '@peblish/core/comments/input';
import { NewComment } from '@peblish/schema/api/comment-writes';
import { Comment } from '@peblish/schema/api/comments';
import { Id } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { spendActionBudget } from '../budget.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { checkedBy, lineFeeds } from './_write-input.ts';
import { writtenComment } from './_write-posts.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/posts/{id}/comments',
  scope: 'comments:write',
  summary:
    "Comment on a post, or reply to one of its comments with parentId (this spends the comment budget the website's comment form spends).",
  params: type({ '+': 'reject', id: Id }),
  body: NewComment,
  status: 201,
  response: Comment,
  handle: async ({ caller, params, body }) => {
    const input = checkedBy(CoreComment, { bodyMd: lineFeeds(body.body) }, { bodyMd: 'body' });
    await spendActionBudget(caller, 'comment');
    const created = unwrap(await createCommentAs(caller.principal, { postId: params.id, parentId: body.parentId ?? null }, input));
    return writtenComment(caller, params.id, created.id);
  },
});
