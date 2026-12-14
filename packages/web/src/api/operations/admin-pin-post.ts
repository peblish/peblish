import { sitePinAs } from '@peblish/core/bans/service';
import { ModAction, ModNote, IdParams } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/posts/{id}/feature',
  scope: 'admin:pins',
  summary: "Pin a post at the top of this site's Home and Local (site admins). It stays on this server and is not sent to other instances.",
  params: IdParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(await sitePinAs(caller.principal, params.id, modInput(body)));
    return { modlogId };
  },
});
