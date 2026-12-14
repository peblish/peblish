import { lockAs } from '@peblish/core/bans/service';
import { ModAction, ModNote, IdParams } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/posts/{id}/lock',
  scope: 'mod:write',
  summary: 'Lock a post: it takes no new comments (moderators of a community this server hosts).',
  params: IdParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(await lockAs(caller.principal, params.id, modInput(body)));
    return { modlogId };
  },
});
