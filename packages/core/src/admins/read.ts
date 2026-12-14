import type { ActingPrincipal } from '@peblish/schema/authz';
import type { RefusalReason } from '@peblish/schema/refusal';
import type { ActorRef } from '@peblish/schema/views';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { adminReader } from '../authz/admin-read.ts';
import { authorize } from '../authz/authorize.ts';
import { contentCounts, findActorByHandle } from '../bans/read.ts';
import { db as readDb, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authUser } from '../db/tables/auth.ts';
import { modlog } from '../db/tables/moderation.ts';
import type { Result } from '../identity/result.ts';
import { siteBanned } from '../authz/roles.ts';

// What the Admins tab shows: the site's admins, and the person its form asks about. For an admin
// only (adminReader). "Admin since" and "made by" come from the person's latest admin.grant modlog
// row; an admin made another way (the first admin, from the command line) has none.

export type AdminRow = {
  person: ActorRef;
  /** The account's two-factor is on: without it the admin pages stay closed to them. */
  twoFactor: boolean;
  /** A site ban is in force: a banned admin has no admin authority either. */
  banned: boolean;
  /** No other usable admin remains besides them: removing them, or their stepping down, is refused. */
  last: boolean;
  /** When the account was made. */
  joinedAt: string;
  /** The latest grant on this page, if any. */
  granted: { at: string; by: ActorRef | null } | null;
};

const ref = (row: { id: string; apId: string; name: string; displayName: string | null }): ActorRef => ({
  id: row.id,
  apId: row.apId,
  kind: 'Person',
  name: row.name,
  displayName: row.displayName,
  local: true,
  handle: row.name,
});

const personColumns = { id: actors.id, apId: actors.apId, name: actors.name, displayName: actors.displayName };

/** Every local admin account, oldest first. */
export async function listAdmins(viewer: ActingPrincipal | null, q: Queryable = readDb()): Promise<Result<{ admins: AdminRow[] }>> {
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const rows = await q
    .select({
      ...personColumns,
      userId: authUser.id,
      twoFactor: authUser.twoFactorEnabled,
      createdAt: authUser.createdAt,
      banned: siteBanned(actors.id),
    })
    .from(authUser)
    .innerJoin(actors, and(eq(actors.userId, authUser.id), eq(actors.local, true), eq(actors.kind, 'Person')))
    .where(and(eq(authUser.role, 'admin'), isNull(actors.deletedAt)))
    .orderBy(asc(authUser.createdAt), asc(actors.name));
  const ids = rows.map((row) => row.id);
  const grants =
    ids.length === 0
      ? []
      : await q
          .selectDistinctOn([modlog.targetActorId], { target: modlog.targetActorId, at: modlog.createdAt, by: modlog.actorId })
          .from(modlog)
          .where(and(eq(modlog.action, 'admin.grant'), inArray(modlog.targetActorId, ids)))
          .orderBy(modlog.targetActorId, desc(modlog.createdAt));
  const byIds = [...new Set(grants.flatMap((grant) => (grant.by ? [grant.by] : [])))];
  const people = byIds.length === 0 ? [] : await q.select(personColumns).from(actors).where(inArray(actors.id, byIds));
  const byId = new Map(people.map((person) => [person.id, ref(person)]));
  const usable = rows.filter((row) => row.twoFactor === true && !row.banned);
  const admins = rows.map((row): AdminRow => {
    const grant = grants.find((g) => g.target === row.id);
    return {
      person: ref(row),
      twoFactor: row.twoFactor === true,
      banned: row.banned,
      last: usable.length === 1 && usable[0]!.id === row.id,
      joinedAt: row.createdAt.toISOString(),
      granted: grant ? { at: grant.at.toISOString(), by: grant.by ? (byId.get(grant.by) ?? null) : null } : null,
    };
  });
  return { ok: true, admins };
}

export type AdminCandidate = {
  person: ActorRef;
  joinedAt: string | null;
  counts: { posts: number; comments: number };
  /** Why they cannot be made an admin now, as admin.grant would answer; null when they can. */
  refusal: RefusalReason | null;
};

/**
 * The person the form asks about by handle, with what the confirmation shows and admin.grant's
 * answer for them (read plain); null when nobody here has that handle. A peer's person we hold is
 * found too, so the form can say only local accounts qualify.
 */
export async function adminCandidate(
  viewer: ActingPrincipal | null,
  handle: string,
  q: Queryable = readDb(),
): Promise<Result<{ candidate: AdminCandidate | null }>> {
  if (!viewer) return { ok: false, reason: 'auth.required' };
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const person = await findActorByHandle(handle, 'Person', q);
  if (!person) return { ok: true, candidate: null };
  const [counts, decision, [account]] = await Promise.all([
    contentCounts(person.id, undefined, q),
    authorize('admin.grant', viewer, { targetActorId: person.id }, { db: q }),
    q
      .select({ createdAt: authUser.createdAt })
      .from(actors)
      .innerJoin(authUser, eq(authUser.id, actors.userId))
      .where(eq(actors.id, person.id)),
  ]);
  return {
    ok: true,
    candidate: {
      person,
      joinedAt: account?.createdAt.toISOString() ?? null,
      counts,
      refusal: decision.ok ? null : decision.reason,
    },
  };
}
