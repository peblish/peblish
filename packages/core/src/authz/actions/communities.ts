import { ACTOR_NAME } from '@peblish/schema/actor-urls';
import type { ActingPrincipal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { MINIMUM_AGE, RESERVED_NAMES } from '@peblish/schema/identity';
import { and, eq, sql } from 'drizzle-orm';
import {
  liveCommunitiesCreated,
  MEMBER_COMMUNITY_CAP,
  MEMBER_CREATE_RATE,
  membersCanCreateCommunities,
  recentCommunitiesCreated,
} from '../../communities/member-create.ts';
import type { Queryable } from '../../db/read.ts';
import { actors } from '../../db/tables/actors.ts';
import { authUser } from '../../db/tables/auth.ts';
import { communityModerators } from '../../db/tables/moderation.ts';
import { sessionPassedTwoFactor } from '../../identity/second-factor.ts';
import type { Frozen } from '../frozen.ts';
import { allow, deny, forNoKeyUpdate, forShare, type PolicyRequest, type PolicyResult } from '../policy.ts';
import { emailUnverified, moderationAuthority } from '../roles.ts';
import { siteBanned } from '../principal.ts';
import { communityDenial, communityState, isBanned } from '../state.ts';

// Owned by lane F: local communities (M14). Admins create them, and members with two-factor
// while communities.member_create is on (createGate); the owner, a moderator or an
// admin edit them; the owner or an admin manage the moderators. Rows are read in the lock
// order of state.ts: the community's actor row first (communityState, FOR NO KEY UPDATE: every
// write here updates it or inserts rows that hang off it), then what the decision rests on.
// Moderator rows are only ever read FOR SHARE or, for the one row set_moderator changes,
// FOR NO KEY UPDATE after the community row, so writers of one community take turns on that row
// and never wait on each other in a cycle.

/** The acting actor's login: its user, its site role and whether two-factor is on; null without one. */
async function loginOf(db: Queryable, lock: boolean, actorId: Uuid) {
  const [login] = await forShare(
    db
      .select({ userId: authUser.id, role: authUser.role, twoFactorEnabled: authUser.twoFactorEnabled })
      .from(actors)
      .innerJoin(authUser, eq(authUser.id, actors.userId))
      .where(eq(actors.id, actorId)),
    lock,
  );
  return login ?? null;
}

/**
 * A site admin with two-factor on, as lane A's admin policies (identity.ts) decide it. The
 * recheck's principal refresh already drops an admin without two-factor to 'user'; this
 * precheck says why when a session claims admin that the database does not back.
 */
async function denyUnlessAdmin(principal: Frozen<ActingPrincipal>, db: Queryable, lock: boolean): Promise<PolicyResult | null> {
  if (principal.kind !== 'local' || principal.siteRole !== 'admin') return deny('auth.admin_required');
  const admin = await loginOf(db, lock, principal.actorId);
  if (admin?.role !== 'admin') return deny('auth.admin_required');
  if (!admin.twoFactorEnabled) return deny('admin.two_factor_required');
  return null;
}

/** What the create gate is asked about: the session the request came with, for a member's two-factor. */
export type CreateSession = { sessionId?: Uuid };

/**
 * Who may create a community at all, before its name is judged; /c/new asks this alone. A
 * session that claims admin is judged as an admin and is not limited. Anyone else needs, in
 * this order: communities.member_create on (off, the action stays admin-only, as before), a
 * local, live, not site-banned Person with a verified email (the guards of a member's other
 * writes; the recheck's principal refresh repeats the first two), two-factor on for the
 * account and passed by this session (`sessionId`, its own and live: the rule admin authority
 * follows, identity/second-factor.ts), fewer live communities created than
 * MEMBER_COMMUNITY_CAP and fewer creates in the window than MEMBER_CREATE_RATE. The session
 * mark and the counts are read plain: a create takes a per-actor advisory lock before its
 * recheck (communities/create.ts), so two creates by one member take turns and the second
 * counts the first.
 */
export async function createGate({ principal, subject, db, lock }: PolicyRequest<CreateSession>): Promise<PolicyResult> {
  if (principal.kind === 'local' && principal.siteRole === 'admin')
    return (await denyUnlessAdmin(principal, db, lock)) ?? allow({ kind: 'site-admin', actorId: principal.actorId });
  if (principal.kind !== 'local' || !(await membersCanCreateCommunities(db, lock))) return deny('auth.admin_required');
  const { actorId } = principal;
  const [actor] = await forShare(
    db.select({ kind: actors.kind, local: actors.local, deletedAt: actors.deletedAt }).from(actors).where(eq(actors.id, actorId)),
    lock,
  );
  if (actor?.kind !== 'Person' || !actor.local) return deny('auth.required');
  if (actor.deletedAt) return deny('auth.actor_deleted');
  if (await siteBanned(db, actorId)) return deny('auth.site_banned');
  if (await emailUnverified({ db, lock }, actorId)) return deny('auth.email_unverified');
  const login = await loginOf(db, lock, actorId);
  if (!login?.twoFactorEnabled) return deny('auth.two_factor_required');
  const { sessionId } = subject;
  if (!sessionId || !(await sessionPassedTwoFactor(sessionId, { q: db, userId: login.userId })))
    return deny('auth.two_factor_sign_in_required');
  if ((await liveCommunitiesCreated(db, actorId)) >= MEMBER_COMMUNITY_CAP) return deny('community.create_limit');
  if ((await recentCommunitiesCreated(db, actorId)) >= MEMBER_CREATE_RATE.max) return deny('community.rate_limited');
  return allow({ kind: 'local-role', actorId, role: 'user', communityId: null });
}

type Role = 'owner' | 'moderator';

export const policies = {
  /**
   * A signed-in local person declares they are 16 or older on the NSFW gate page. The caller
   * computes `age` from the date of birth it never stores, as account.register does: null when
   * the date is not a real one. The body writes only the person's own declaration row.
   */
  'age.declare': async ({ principal, subject }: PolicyRequest<{ age: number | null }>) => {
    if (principal.kind !== 'local') return deny('auth.required');
    if (subject.age === null) return deny('age.declaration_required');
    if (subject.age < MINIMUM_AGE) return deny('age.under_16');
    return allow({ kind: 'owner', actorId: principal.actorId });
  },

  /**
   * A community under a name that is valid, not reserved and free among all local actors,
   * Persons included, in any case, by a site admin with two-factor or a member who passes
   * createGate (with the request's `sessionId`). The insert's unique index settles a race
   * between two creates of one name (the mutation refuses name.taken).
   */
  'community.create': async (request: PolicyRequest<{ name: string } & CreateSession>) => {
    const { subject, db } = request;
    const gate = await createGate(request);
    if (!gate.ok) return gate;
    if (!ACTOR_NAME.test(subject.name)) return deny('name.invalid');
    if (RESERVED_NAMES.has(subject.name.toLowerCase())) return deny('name.reserved');
    const [taken] = await db
      .select({ id: actors.id })
      .from(actors)
      .where(and(eq(actors.local, true), sql`lower(${actors.name}) = ${subject.name.toLowerCase()}`));
    if (taken) return deny('name.taken');
    return gate;
  },

  /** The owner, a moderator or a site admin edits a local community that is neither deleted nor removed. */
  'community.update': async (request: PolicyRequest<{ communityId: Uuid }>) => {
    if (request.principal.kind !== 'local') return deny('auth.required');
    const community = await communityState(request, request.subject.communityId);
    if (!community) return deny('target.not_found');
    if (!community.local) return deny('community.not_local');
    const closed = communityDenial(community);
    if (closed) return closed;
    return moderationAuthority(request, community);
  },

  /**
   * The owner or a site admin appoints a moderator, or removes one from the moderators (role
   * null), in a local community. The target is a live Person other than yourself
   * (target.protected), not banned from the community when appointed, and the role must differ
   * from the one held (community.role_unchanged). Owners stay as they are: making someone an
   * owner, or changing or removing an owner's role, is refused
   * (community.owner_change_unavailable) until the website has a page for it.
   */
  'community.set_moderator': async (request: PolicyRequest<{ communityId: Uuid; actorId: Uuid; role: Role | null }>) => {
    const { principal, subject, db, lock } = request;
    if (principal.kind !== 'local') return deny('auth.required');
    const community = await communityState(request, subject.communityId);
    if (!community) return deny('target.not_found');
    if (!community.local) return deny('community.not_local');
    const closed = communityDenial(community);
    if (closed) return closed;
    const authority = await moderationAuthority(request, community);
    if (!authority.ok) return authority.reason === 'mod.moderator_required' ? deny('community.owner_required') : authority;
    if (authority.authority.kind === 'local-role' && authority.authority.role !== 'owner') return deny('community.owner_required');

    // The target's actor row is only read here (FOR SHARE), as a community ban reads its target's.
    const [target] = await forShare(
      db.select({ kind: actors.kind, deletedAt: actors.deletedAt }).from(actors).where(eq(actors.id, subject.actorId)),
      lock,
    );
    if (target?.kind !== 'Person' && target?.kind !== 'Application') return deny('target.not_found');
    if (target.kind === 'Application' || subject.actorId === principal.actorId) return deny('target.protected');
    if (target.deletedAt) return deny('target.deleted');
    if (subject.role === 'owner') return deny('community.owner_change_unavailable');
    if (subject.role !== null && (await isBanned(request, community.id, subject.actorId))) return deny('target.banned');

    // The write body changes this row, so it is read FOR NO KEY UPDATE; an expired row holds no role.
    const [held] = await forNoKeyUpdate(
      db
        .select({ role: communityModerators.role, expiresAt: communityModerators.expiresAt })
        .from(communityModerators)
        .where(and(eq(communityModerators.communityId, community.id), eq(communityModerators.moderatorId, subject.actorId))),
      lock,
    );
    const current = held && (!held.expiresAt || held.expiresAt.getTime() > Date.now()) ? held.role : null;
    if (current === 'owner') return deny('community.owner_change_unavailable');
    if (current === subject.role) return deny('community.role_unchanged');
    return authority;
  },
};
