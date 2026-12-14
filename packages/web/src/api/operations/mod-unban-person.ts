import { unbanAs } from '@peblish/core/bans/service';
import { CommunityPersonParams, ModAction, ModNote } from '@peblish/schema/api/mod';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/mod/communities/{id}/bans/{personId}',
  scope: 'mod:write',
  summary: "Lift a person's ban from a community (the community's moderators).",
  params: CommunityPersonParams,
  body: ModNote,
  response: ModAction,
  handle: async ({ caller, params, body }) => {
    const { modlogId } = unwrap(
      await unbanAs(caller.principal, { communityId: params.id, targetActorId: params.personId }, modInput(body)),
    );
    return { modlogId };
  },
});
