import { setModeratorAs } from '@peblish/core/communities/moderators';
import { CommunityPersonParams, ModAction, ModNote } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/mod/communities/{id}/moderators/{personId}',
  scope: 'mod:write',
  summary: "Remove a moderator from a community this server hosts (the community's owners). An owner is never removed here.",
  params: CommunityPersonParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const subject = { communityId: params.id, actorId: params.personId, role: null };
    const { modlogId } = unwrap(await setModeratorAs(caller.principal, subject, modInput(body)));
    return { modlogId };
  },
});
