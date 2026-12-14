import { banAs } from '@peblish/core/bans/service';
import { BanBody, CommunityPersonParams, ModAction } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { banEnd, modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/mod/communities/{id}/bans/{personId}',
  scope: 'mod:write',
  summary:
    "Ban a person from a community, with a reason, until a time or for good, optionally removing their content there (the community's moderators).",
  params: CommunityPersonParams,
  body: BanBody,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const input = { ...modInput(body), expiresAt: banEnd(body.expiresAt), removeContent: body.removeContent ?? false };
    const { modlogId } = unwrap(await banAs(caller.principal, { communityId: params.id, targetActorId: params.personId }, input));
    return { modlogId };
  },
});
