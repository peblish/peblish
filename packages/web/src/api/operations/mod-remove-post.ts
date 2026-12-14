import { removeAs } from '@peblish/core/bans/service';
import { ModAction, ModReason, IdParams } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/posts/{id}/remove',
  scope: 'mod:write',
  summary: 'Remove a post from its community, with a reason (moderators of the community).',
  params: IdParams,
  body: ModReason,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(await removeAs(caller.principal, { kind: 'post', id: params.id }, modInput(body)));
    return { modlogId };
  },
});
