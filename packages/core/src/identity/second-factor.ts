import type { Uuid } from '@peblish/schema/ids';
import { and, eq, gt, sql } from 'drizzle-orm';
import { db, type Queryable } from '../db/read.ts';
import { authSession } from '../db/tables/auth.ts';
import { sessionTwoFactor } from './tables.ts';

// Whether a session passed two-factor (B07 A1, session-two-factor.ts has who writes the mark).
// Kept apart from that module, which loads better-auth, so policies can ask it too: an admin's
// authority (currentSession) and a member's community.create (authz/actions/communities.ts)
// both need the account's two-factor on and this session's mark.

/**
 * Whether the session passed two-factor (itself, or the session it replaced). With `userId`,
 * also that it is that user's own session and has not expired. Reads through `q` plain.
 * Expiry is judged by clock_timestamp(), not now(): inside a transaction now() is when it began,
 * so a session that ran out while a write waited for a lock (communities/create.ts) would pass.
 */
export async function sessionPassedTwoFactor(
  sessionId: Uuid,
  { q = db(), userId }: { q?: Queryable; userId?: Uuid } = {},
): Promise<boolean> {
  const [row] = await q
    .select({ id: sessionTwoFactor.sessionId })
    .from(sessionTwoFactor)
    .innerJoin(authSession, eq(authSession.id, sessionTwoFactor.sessionId))
    .where(
      and(
        eq(sessionTwoFactor.sessionId, sessionId),
        userId === undefined ? undefined : and(eq(authSession.userId, userId), gt(authSession.expiresAt, sql`clock_timestamp()`)),
      ),
    );
  return row !== undefined;
}
