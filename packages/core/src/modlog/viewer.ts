import type { Principal } from '@peblish/schema/authz';
import { and, eq, isNull } from 'drizzle-orm';
import { freshModerator } from '../authz/roles.ts';
import { db as readDb, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { communityModerators } from '../db/tables/moderation.ts';
import type { ModlogViewer } from './filters.ts';

/**
 * Who `principal` is to the modlog: a site admin (as the principal claims it), the communities
 * they moderate now (a local row until it expires, a remote mirror while verified, live
 * communities only) and themselves. Null for anyone but a local person, who reads the public
 * rows. The website and the API both ask here, so they show the same rows.
 */
export async function modlogViewer(principal: Principal, q: Queryable = readDb()): Promise<ModlogViewer | null> {
  if (principal.kind !== 'local') return null;
  const rows = await q
    .select({ id: communityModerators.communityId })
    .from(communityModerators)
    .innerJoin(actors, eq(actors.id, communityModerators.communityId))
    .where(and(eq(communityModerators.moderatorId, principal.actorId), freshModerator, eq(actors.kind, 'Group'), isNull(actors.deletedAt)));
  return { admin: principal.siteRole === 'admin', moderates: rows.map((row) => row.id), actorId: principal.actorId };
}

/** An admin, or someone who moderates a community: the page's Moderator view line. */
export const isStaff = (viewer: ModlogViewer | null): boolean => !!viewer && (viewer.admin || viewer.moderates.length > 0);
