import type { Uuid } from '@peblish/schema/ids';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { otherUsableAdmins } from '../authz/actions/admins.ts';
import { siteBanned } from '../authz/roles.ts';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authUser } from '../db/tables/auth.ts';
import type { WriteTx } from '../db/write.ts';

// The site keeps at least one usable admin: role admin, two-factor on, a live actor and no site
// ban in force (authz/actions/admins.ts). Every change that can take the last one away takes the
// admins advisory lock in its own transaction, decides and writes there, and holds no other
// connection while it waits or decides: a role change (admins/mutations.ts), turning two-factor off
// (two-factor.ts), deleting your own account (delete.ts) and claiming an unverified address
// (pre-claim.ts). Under it, a second change waits for the first to commit, then counts what the
// first left. The wait is bounded (lockWait): behind a stuck holder a change is refused as
// admin.busy instead of queueing.

const adminsLock = sql`select pg_advisory_xact_lock(hashtext('peblish.admins'))`;

/** How long a change waits for the admins lock before it is refused as admin.busy. */
export const lockWait = '5s';

/**
 * Takes the admins lock in `t`, waiting at most lockWait. False when the wait ran out: the
 * transaction is then aborted, so the caller must throw (its refusal) at once and run nothing more.
 */
export async function takeAdminsLock(t: WriteTx): Promise<boolean> {
  await t.execute(sql.raw(`set local lock_timeout = '${lockWait}'`));
  try {
    await t.execute(adminsLock);
  } catch (error) {
    if (isLockTimeout(error)) return false;
    throw error;
  }
  // Only this wait is bounded: the rest of the transaction keeps the server's own setting.
  await t.execute(sql`set local lock_timeout to default`);
  return true;
}

/** Thrown where a busy admins lock has no refusal of its own to answer with (pre-claim.ts); its callers answer admin.busy. */
export class AdminsBusy extends Error {
  constructor() {
    super('the admins lock is busy; try again');
  }
}

/** Postgres's lock_not_available (55P03), wherever the driver wrapped it. */
function isLockTimeout(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) if ('code' in cause && cause.code === '55P03') return true;
  return false;
}

/** Whether the account's role is admin, read in `q`: only an admin's change needs the admins lock. */
export async function isAdminAccount(q: Queryable, userId: Uuid): Promise<boolean> {
  const [row] = await q.select({ role: authUser.role }).from(authUser).where(eq(authUser.id, userId));
  return row?.role === 'admin';
}

/** Whether the account is a usable admin and no other usable admin remains. */
export async function isLastUsableAdmin(q: Queryable, userId: Uuid): Promise<boolean> {
  const [row] = await q
    .select({ id: authUser.id })
    .from(authUser)
    .innerJoin(actors, and(eq(actors.userId, authUser.id), eq(actors.local, true), eq(actors.kind, 'Person')))
    .where(
      and(
        eq(authUser.id, userId),
        eq(authUser.role, 'admin'),
        eq(authUser.twoFactorEnabled, true),
        isNull(actors.deletedAt),
        sql`not ${siteBanned(actors.id)}`,
      ),
    );
  return row !== undefined && (await otherUsableAdmins(q, userId)) === 0;
}

/** isLastUsableAdmin, read plain: for a form to refuse before it spends a password or code. Core decides again under the lock. */
export const lastUsableAdmin = (userId: Uuid) => isLastUsableAdmin(db(), userId);
