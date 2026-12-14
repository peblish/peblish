import { siteUnpinAs } from '@peblish/core/bans/service';
import { ModAction, ModNote, IdParams } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/posts/{id}/unfeature',
  scope: 'admin:pins',
  summary: "Take a post's pin off this site's Home and Local (site admins).",
  params: IdParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(await siteUnpinAs(caller.principal, params.id, modInput(body)));
    return { modlogId };
  },
});
