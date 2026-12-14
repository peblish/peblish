import type { Uuid } from '@peblish/schema/ids';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { authAccount, authSession, authTwoFactor, authUser } from '../db/tables/auth.ts';
import type { WriteTx } from '../db/write.ts';
import { AdminsBusy, isLastUsableAdmin, takeAdminsLock } from './last-admin.ts';
import { apiTokens, totpSteps } from './tables.ts';

/**
 * A pre-claimed address: an account whose address was never verified, now proven by its owner
 * (an emailed code or link, or Google). Whoever registered it may not be that owner, so every way
 * in they set up goes, inside the proof's transaction: every linked login (the password and any
 * Google link), every session (with its two-factor mark), every API token (revoked, elevated ones
 * included), two-factor and its replay steps, and the admin role. The address then counts as verified. Our own code: better-auth's
 * revokeUnprovenAccountAccess locks with an id that is not a uuid. Returns whether it wiped
 * anything (the page tells the member); false for a verified account, which it leaves alone.
 */
export async function claimUnverified(tx: WriteTx, userId: Uuid): Promise<boolean> {
  // A verified account, the usual sign-in, is left alone at once: no lock of any kind.
  const [seen] = await tx.select({ verified: authUser.emailVerified, role: authUser.role }).from(authUser).where(eq(authUser.id, userId));
  if (!seen || seen.verified) return false;
  // An unverified admin (made before grants needed a verified address, or by hand) is claimed under the admins
  // lock, taken before the row lock as every admin change takes it, and never while it is the last usable admin.
  // A busy lock throws AdminsBusy: the proof's transaction rolls back whole, and its caller answers admin.busy.
  if (seen.role === 'admin') {
    if (!(await takeAdminsLock(tx))) throw new AdminsBusy();
    if (await isLastUsableAdmin(tx, userId)) return false;
  }
  // Read again under the row lock: a claim that went first leaves the address verified.
  const [user] = await tx.select({ verified: authUser.emailVerified }).from(authUser).where(eq(authUser.id, userId)).for('update');
  if (!user || user.verified) return false;
  await tx.delete(authAccount).where(eq(authAccount.userId, userId));
  await tx.delete(authSession).where(eq(authSession.userId, userId));
  await tx
    .update(apiTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  await tx.delete(authTwoFactor).where(eq(authTwoFactor.userId, userId));
  await tx.delete(totpSteps).where(eq(totpSteps.userId, userId));
  // The role goes too: whoever registered the address may have been made an admin.
  await tx
    .update(authUser)
    .set({ emailVerified: true, twoFactorEnabled: false, role: 'user', updatedAt: new Date() })
    .where(eq(authUser.id, userId));
  return true;
}
