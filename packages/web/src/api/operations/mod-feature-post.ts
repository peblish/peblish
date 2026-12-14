import { pinAs } from '@peblish/core/bans/service';
import { ModAction, ModNote, IdParams } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/posts/{id}/feature',
  scope: 'mod:write',
  summary: 'Feature (pin) a post at the top of its community (moderators of a community this server hosts).',
  params: IdParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(await pinAs(caller.principal, params.id, modInput(body)));
    return { modlogId };
  },
});
