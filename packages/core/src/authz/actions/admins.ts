import type { Uuid } from '@peblish/schema/ids';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Queryable } from '../../db/read.ts';
import { actors } from '../../db/tables/actors.ts';
import { authUser } from '../../db/tables/auth.ts';
import { allow, deny, forNoKeyUpdate, forShare, type PolicyRequest, type PolicyResult } from '../policy.ts';
import { siteBanned } from '../principal.ts';
import { siteBanned as siteBannedSql } from '../roles.ts';
import { denyUnlessAdmin } from './settings.ts';

// Making and removing site admins (core admins/, the Admins tab). Only an admin with two-factor
// acts, on a local person with a login. The body sets the target's auth_user.role, so that row is
// read FOR NO KEY UPDATE under lock; the mutation takes the admins advisory lock before the
// recheck (admins/mutations.ts), so two role changes never interleave and the count of usable
// admins below cannot be raced by another one.
//
// A usable admin is one the admin pages open for: role admin, two-factor on, a live actor and no
// site ban in force. A removal or a step-down that would leave none is refused (admin.last).

type Subject = { targetActorId: Uuid };

/** The target's login, or the deny: a live local person with an account. */
async function targetLogin(
  request: PolicyRequest<Subject>,
): Promise<{ denied: PolicyResult } | { userId: Uuid; role: string; twoFactor: boolean; emailVerified: boolean }> {
  const { db, lock, subject } = request;
  const [actor] = await forShare(
    db
      .select({ kind: actors.kind, local: actors.local, userId: actors.userId, deletedAt: actors.deletedAt })
      .from(actors)
      .where(eq(actors.id, subject.targetActorId)),
    lock,
  );
  if (!actor || actor.kind !== 'Person') return { denied: deny('target.not_found') };
  if (!actor.local) return { denied: deny('admin.not_local') };
  if (actor.deletedAt) return { denied: deny('target.deleted') };
  if (!actor.userId) return { denied: deny('target.not_found') };
  const [login] = await forNoKeyUpdate(
    db
      .select({ role: authUser.role, twoFactor: authUser.twoFactorEnabled, emailVerified: authUser.emailVerified })
      .from(authUser)
      .where(eq(authUser.id, actor.userId)),
    lock,
  );
  if (!login) return { denied: deny('target.not_found') };
  return { userId: actor.userId, role: login.role, twoFactor: login.twoFactor === true, emailVerified: login.emailVerified };
}

/** How many usable admins there are besides the account `userId`. Read plain: the advisory lock serialises role changes. */
export async function otherUsableAdmins(db: Queryable, userId: Uuid): Promise<number> {
  const rows = await db
    .select({ id: authUser.id })
    .from(authUser)
    .innerJoin(actors, and(eq(actors.userId, authUser.id), eq(actors.local, true), eq(actors.kind, 'Person')))
    .where(
      and(
        eq(authUser.role, 'admin'),
        eq(authUser.twoFactorEnabled, true),
        ne(authUser.id, userId),
        isNull(actors.deletedAt),
        sql`not ${siteBannedSql(actors.id)}`,
      ),
    );
  return rows.length;
}

export const policies = {
  /** An admin with two-factor makes a local person with a verified email, two-factor on and no site ban an admin. */
  'admin.grant': async (request: PolicyRequest<Subject>) => {
    const { principal, db, lock } = request;
    const denied = await denyUnlessAdmin(principal, db, lock);
    if (denied) return denied;
    const target = await targetLogin(request);
    if ('denied' in target) return target.denied;
    if (target.role === 'admin') return deny('admin.already');
    // An unverified address can still be claimed by its owner (identity/pre-claim.ts), who would take over the account.
    if (!target.emailVerified) return deny('admin.target_email_unverified');
    if (!target.twoFactor) return deny('admin.target_two_factor_off');
    if (await siteBanned(db, request.subject.targetActorId)) return deny('target.site_banned');
    return allow({ kind: 'site-admin', actorId: principal.actorId });
  },

  /** An admin with two-factor removes an admin, or steps down (the target is themselves), while another usable admin remains. */
  'admin.revoke': async (request: PolicyRequest<Subject>) => {
    const { principal, db, lock } = request;
    const denied = await denyUnlessAdmin(principal, db, lock);
    if (denied) return denied;
    const target = await targetLogin(request);
    if ('denied' in target) return target.denied;
    if (target.role !== 'admin') return deny('admin.not_admin');
    if ((await otherUsableAdmins(db, target.userId)) === 0) return deny('admin.last');
    return allow({ kind: 'site-admin', actorId: principal.actorId });
  },
};
