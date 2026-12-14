import type { Uuid } from '@peblish/schema/ids';
import { siteSettings as contract } from '@peblish/schema/site-settings';
import { and, eq, gt, isNull, notExists, sql } from 'drizzle-orm';
import { forShare } from '../authz/policy.ts';
import { db as readDb, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { modlog } from '../db/tables/moderation.ts';
import { siteSettings } from '../db/tables/site.ts';
import { communityRemovals } from '../moderation/tables.ts';

// Members creating communities (communities.member_create). Site admins are not limited by
// anything here. A creation is recorded by its community.create modlog row (append-only, written
// in the create's own transaction, naming the creator), so both counts below read that row:
// handing a community to another owner changes neither.

/** The live communities one member may have created. Phase 2 lets a member ask for more. */
export const MEMBER_COMMUNITY_CAP = 3;

/** Creates per member in a rolling window, since each one mints a federated actor. Deleted ones count too. */
export const MEMBER_CREATE_RATE = { max: 2, hours: 24 };

const key = 'communities.member_create';

/**
 * Whether members may create communities now: the setting, or its default (off) when no row exists.
 * Under `lock` the row is read FOR SHARE, as the kill switches are, so turning it off waits for a
 * create in flight. The home loader's `membersCanCreateCommunities` is this value.
 */
export async function membersCanCreateCommunities(q: Queryable = readDb(), lock = false): Promise<boolean> {
  const [row] = await forShare(q.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, key)), lock);
  return row ? contract[key].schema.assert(row.value) : contract[key].default;
}

/** The communities this actor created that are still live: a local Group neither deleted nor removed. */
export async function liveCommunitiesCreated(q: Queryable, actorId: Uuid): Promise<number> {
  const [row] = await q
    .select({ count: sql<number>`count(*)::int` })
    .from(actors)
    .innerJoin(modlog, and(eq(modlog.communityId, actors.id), eq(modlog.action, 'community.create')))
    .where(
      and(
        eq(modlog.actorId, actorId),
        eq(actors.kind, 'Group'),
        eq(actors.local, true),
        isNull(actors.deletedAt),
        notExists(
          q.select({ id: communityRemovals.communityId }).from(communityRemovals).where(eq(communityRemovals.communityId, actors.id)),
        ),
      ),
    );
  return row?.count ?? 0;
}

/** The communities this actor created within the rate window, whatever has become of them since. */
export async function recentCommunitiesCreated(q: Queryable, actorId: Uuid): Promise<number> {
  const [row] = await q
    .select({ count: sql<number>`count(*)::int` })
    .from(modlog)
    .where(
      and(
        eq(modlog.action, 'community.create'),
        eq(modlog.actorId, actorId),
        gt(modlog.createdAt, sql`now() - make_interval(hours => ${MEMBER_CREATE_RATE.hours})`),
      ),
    );
  return row?.count ?? 0;
}
