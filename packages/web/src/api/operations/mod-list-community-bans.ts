import { readCommunityBans } from '@peblish/core/moderation/community-bans';
import { CommunityBanPage, CommunityBansQuery, IdParams } from '@peblish/schema/api/mod';
import { pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { positionOf, refMaker } from './_mod.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/mod/communities/{id}/bans',
  scope: 'mod:read',
  summary: "The bans in force in a community, newest first (the community's moderators).",
  params: IdParams,
  query: CommunityBansQuery,
  response: CommunityBanPage,
  handle: async ({ caller, params, query }) => {
    const limit = pageLimit(query);
    const position = positionOf(query.cursor);
    const after = position && { at: position.at, actorId: position.id };
    const { bans } = unwrap(await readCommunityBans(caller.principal, params.id, { after, limit }));
    const refs = await refMaker();
    const page = pageOf(bans, limit, (ban) => ({ at: ban.position.at, id: ban.position.actorId }));
    return {
      items: page.items.map((ban) => ({
        person: refs.person(ban.person),
        reason: ban.reason,
        expiresAt: ban.expiresAt,
        createdAt: ban.createdAt,
        bannedBy: ban.bannedBy && refs.person(ban.bannedBy),
      })),
      nextCursor: page.nextCursor,
    };
  },
});
