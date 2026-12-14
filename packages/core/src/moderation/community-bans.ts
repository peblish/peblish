import type { Principal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import type { ActorRef } from '@peblish/schema/views';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { frozenCopy } from '../authz/frozen.ts';
import { freshModerator, moderationAuthority } from '../authz/roles.ts';
import { communityDenial, communityState } from '../authz/state.ts';
import { db as readDb, type Queryable } from '../db/read.ts';
import { communityModerators } from '../db/tables/moderation.ts';
import type { Result } from '../identity/result.ts';
import { readActors } from '../reports/read.ts';
import { communityBans } from './tables.ts';

export type CommunityBan = {
  person: ActorRef;
  reason: string | null;
  /** Null for a permanent ban. */
  expiresAt: string | null;
  createdAt: string;
  bannedBy: ActorRef | null;
};

/** Where a page of bans left off: the last ban's created_at as Postgres prints it (microseconds kept), and its person. */
export type BanPosition = { at: string; actorId: Uuid };

const createdAtText = sql<string>`${communityBans.createdAt}::text`;

/** Whether the actor holds a moderator or owner row in the community that grants now (roles.ts freshModerator). */
async function moderatesNow(q: Queryable, communityId: Uuid, actorId: Uuid): Promise<boolean> {
  const [row] = await q
    .select({ id: communityModerators.moderatorId })
    .from(communityModerators)
    .where(and(eq(communityModerators.communityId, communityId), eq(communityModerators.moderatorId, actorId), freshModerator));
  return row !== undefined;
}

/**
 * The bans in force in a community, newest first, for whoever may moderate it (roles.ts
 * moderationAuthority, the rule every moderation policy applies): anyone else is refused with
 * that rule's reason. An expired ban is not listed. `limit + 1` rows are read so the caller
 * knows whether more follow.
 */
export async function readCommunityBans(
  principal: Principal,
  communityId: Uuid,
  page: { after?: BanPosition | null; limit: number },
  q: Queryable = readDb(),
): Promise<Result<{ bans: (CommunityBan & { position: BanPosition })[] }>> {
  if (principal.kind === 'anonymous') return { ok: false, reason: 'auth.required' };
  const community = await communityState({ db: q, lock: false }, communityId);
  if (!community) return { ok: false, reason: 'target.not_found' };
  const closed = communityDenial(community);
  if (closed) return closed;
  const authority = await moderationAuthority({ principal: frozenCopy(principal, 'principal'), db: q, lock: false }, community);
  if (!authority.ok) return authority;
  // The moderator cache may still hold a role taken away in the last minute; a list of bans is
  // read from current rows, as the modlog viewer and the report scope read standing.
  if (authority.authority.kind === 'local-role' && !(await moderatesNow(q, communityId, authority.authority.actorId)))
    return { ok: false, reason: 'mod.moderator_required' };
  const { after } = page;
  const rows = await q
    .select({
      actorId: communityBans.actorId,
      reason: communityBans.reason,
      expiresAt: communityBans.expiresAt,
      bannedBy: communityBans.bannedBy,
      createdAt: communityBans.createdAt,
      at: createdAtText,
    })
    .from(communityBans)
    .where(
      and(
        eq(communityBans.communityId, communityId),
        or(isNull(communityBans.expiresAt), gt(communityBans.expiresAt, sql`now()`)),
        after
          ? sql`(${communityBans.createdAt}, ${communityBans.actorId}) < (${after.at}::timestamptz, ${after.actorId}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(communityBans.createdAt), desc(communityBans.actorId))
    .limit(page.limit + 1);
  const people = await readActors(q, [...new Set(rows.flatMap((row) => (row.bannedBy ? [row.actorId, row.bannedBy] : [row.actorId])))]);
  return {
    ok: true,
    bans: rows.flatMap((row) => {
      const person = people.get(row.actorId);
      if (!person) return [];
      return [
        {
          person,
          reason: row.reason,
          expiresAt: row.expiresAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
          bannedBy: row.bannedBy ? (people.get(row.bannedBy) ?? null) : null,
          position: { at: row.at, actorId: row.actorId },
        },
      ];
    }),
  };
}
