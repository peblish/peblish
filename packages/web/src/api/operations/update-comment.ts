import { updateCommentAs } from '@peblish/core/comments/actions';
import { CommentEdit as CoreEdit } from '@peblish/core/comments/input';
import { CommentEdit } from '@peblish/schema/api/comment-writes';
import { Comment } from '@peblish/schema/api/comments';
import { Id } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { spendActionBudget } from '../budget.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { checkedBy, lineFeeds } from './_write-input.ts';
import { writtenComment } from './_write-posts.ts';

export const operation = defineOperation({
  method: 'PATCH',
  path: '/comments/{id}',
  scope: 'comments:write',
  summary: "Edit one's own comment: the body is replaced (this spends the comment budget).",
  params: type({ '+': 'reject', id: Id }),
  body: CommentEdit,
  response: Comment,
  handle: async ({ caller, params, body }) => {
    const input = checkedBy(CoreEdit, { bodyMd: lineFeeds(body.body) }, { bodyMd: 'body' });
    await spendActionBudget(caller, 'comment');
    const { postId } = unwrap(await updateCommentAs(caller.principal, params.id, input));
    return writtenComment(caller, postId, params.id);
  },
});
