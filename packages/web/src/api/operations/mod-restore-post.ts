import { restoreAs } from '@peblish/core/bans/service';
import { ModAction, ModNote, IdParams } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/mod/posts/{id}/restore',
  scope: 'mod:write',
  summary: 'Restore a removed post (moderators of the community).',
  params: IdParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(await restoreAs(caller.principal, { kind: 'post', id: params.id }, modInput(body)));
    return { modlogId };
  },
});
