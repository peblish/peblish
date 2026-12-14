import { unlockAs } from '@peblish/core/bans/service';
import { ModAction, ModNote, IdParams } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/posts/{id}/unlock',
  scope: 'mod:write',
  summary: 'Unlock a locked post (moderators of a community this server hosts).',
  params: IdParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(await unlockAs(caller.principal, params.id, modInput(body)));
    return { modlogId };
  },
});
