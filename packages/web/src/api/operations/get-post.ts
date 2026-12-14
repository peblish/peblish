import { PostDetail } from '@peblish/schema/api/posts';
import { Id, NsfwQuery } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { postAnswer } from './_read-posts.ts';
import { viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/posts/{id}',
  scope: 'read',
  summary:
    "One post and its body, as the website shows it to a member who moderates nothing: a removed post without its content. A flagged post only with nsfw=true and the account's 16+ declaration.",
  params: type({ '+': 'reject', id: Id }),
  query: NsfwQuery,
  response: PostDetail,
  handle: ({ params, query, caller }) => postAnswer(params.id, query, viewerOf(caller)),
});
