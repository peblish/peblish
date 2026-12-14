import { setModeratorAs } from '@peblish/core/communities/moderators';
import { CommunityPersonParams, ModAction, ModNote } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/mod/communities/{id}/moderators/{personId}',
  scope: 'mod:write',
  summary: "Make a person a moderator of a community this server hosts (the community's owners). An owner's role is never changed here.",
  params: CommunityPersonParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const subject = { communityId: params.id, actorId: params.personId, role: 'moderator' } as const;
    const { modlogId } = unwrap(await setModeratorAs(caller.principal, subject, modInput(body)));
    return { modlogId };
  },
});
