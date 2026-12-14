import { VoteAnswer, VoteInput } from '@peblish/schema/api/votes';
import { Id } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { setVote } from './_write-votes.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/comments/{id}/vote',
  scope: 'votes:write',
  summary: "Set the caller's vote on a comment to up or down, or take it back with none.",
  params: type({ '+': 'reject', id: Id }),
  body: VoteInput,
  response: VoteAnswer,
  handle: ({ caller, params, body }) => setVote(caller, { kind: 'comment', id: params.id }, body),
});
