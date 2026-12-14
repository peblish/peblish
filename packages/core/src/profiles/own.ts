import type { Principal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import type { ActorRef } from '@peblish/schema/views';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { freshModerator } from '../authz/roles.ts';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authUser } from '../db/tables/auth.ts';
import { instances } from '../db/tables/instances.ts';
import { communityModerators } from '../db/tables/moderation.ts';
import type { Result } from '../identity/result.ts';
import { ageDeclarations } from '../identity/tables.ts';
import { communityRemovals } from '../moderation/tables.ts';

// A local person's own account as they read it themselves (the API's /account): never someone
// else's, so each reader takes the principal and reads only its actor.

export type OwnAccount = {
  actor: ActorRef;
  /** The bio's Markdown source, as the profile form edits it. */
  bio: string | null;
  joinedAt: string;
  emailVerified: boolean;
  ageDeclared: boolean;
};

/** The acting person's own account: its profile text and two yes-or-no facts (a verified email, a 16+ declaration), nothing about how it signs in. */
export async function readOwnAccount(principal: Principal, q: Queryable = db()): Promise<Result<OwnAccount>> {
  if (principal.kind !== 'local') return { ok: false, reason: 'auth.required' };
  const [row] = await q
    .select({
      id: actors.id,
      apId: actors.apId,
      kind: actors.kind,
      name: actors.name,
      displayName: actors.displayName,
      local: actors.local,
      bio: actors.summaryMd,
      joinedAt: sql<Date>`coalesce(${actors.publishedAt}, ${actors.createdAt})`.mapWith(actors.createdAt),
      emailVerified: authUser.emailVerified,
      ageDeclared: sql<boolean>`${ageDeclarations.actorId} is not null`,
    })
    .from(actors)
    .innerJoin(authUser, eq(authUser.id, actors.userId))
    .leftJoin(ageDeclarations, eq(ageDeclarations.actorId, actors.id))
    .where(and(eq(actors.id, principal.actorId), isNull(actors.deletedAt)));
  if (!row) return { ok: false, reason: 'target.not_found' };
  const { bio, joinedAt, emailVerified, ageDeclared, ...actor } = row;
  return { ok: true, actor: { ...actor, handle: actor.name }, bio, joinedAt: joinedAt.toISOString(), emailVerified, ageDeclared };
}

/** Where a page of moderated communities ended: the role's start as Postgres prints it, and the community's id. */
export type ModeratingPosition = { at: string; id: Uuid };

export type OwnModeration = { community: ActorRef; role: 'owner' | 'moderator'; since: string; position: ModeratingPosition };

/**
 * A page of the communities the acting person moderates or owns now, newest role first: a role
 * that grants on this server (freshModerator) in an open community (not deleted, not removed by
 * an admin). Unlike a profile's Moderates, nothing is left out for discoverability or the age
 * gate: these are the person's own roles. `limit + 1` rows are read so the caller knows whether
 * more follow.
 */
export async function moderatingPage(
  principal: Principal,
  page: { after?: ModeratingPosition | null; limit: number },
  q: Queryable = db(),
): Promise<Result<{ rows: OwnModeration[] }>> {
  if (principal.kind !== 'local') return { ok: false, reason: 'auth.required' };
  const { after } = page;
  const rows = await q
    .select({
      id: actors.id,
      apId: actors.apId,
      kind: actors.kind,
      name: actors.name,
      displayName: actors.displayName,
      local: actors.local,
      host: instances.domain,
      role: communityModerators.role,
      createdAt: communityModerators.createdAt,
      at: sql<string>`${communityModerators.createdAt}::text`,
    })
    .from(communityModerators)
    .innerJoin(actors, eq(actors.id, communityModerators.communityId))
    .innerJoin(instances, eq(instances.id, actors.instanceId))
    .where(
      and(
        eq(communityModerators.moderatorId, principal.actorId),
        freshModerator,
        eq(actors.kind, 'Group'),
        isNull(actors.deletedAt),
        sql`not exists (select 1 from ${communityRemovals} where ${communityRemovals.communityId} = ${actors.id})`,
        after ? sql`(${communityModerators.createdAt}, ${actors.id}) < (${after.at}::timestamptz, ${after.id}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(communityModerators.createdAt), desc(actors.id))
    .limit(page.limit + 1);
  return {
    ok: true,
    rows: rows.map(({ host, role, createdAt, at, ...row }) => ({
      community: { ...row, handle: row.local ? row.name : `${row.name}@${host}` },
      role,
      since: createdAt.toISOString(),
      position: { at, id: row.id },
    })),
  };
}
