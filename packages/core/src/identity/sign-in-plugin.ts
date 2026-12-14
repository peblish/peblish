import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { deleteSessionCookie, setSessionCookie } from 'better-auth/cookies';
import { generateRandomString } from 'better-auth/crypto';
import { type } from 'arktype';
import { eq } from 'drizzle-orm';
import { db } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authUser } from '../db/tables/auth.ts';

// Signing in someone whose proof was not a password: an emailed code or link, or Google
// (identity/sign-in.ts calls it). A server-only endpoint (no path: the router never serves it
// and no path hook matches it) so it can set better-auth's own cookies.
//
// Two-factor: better-auth challenges only its own sign-in paths, so for an account with
// two-factor on this writes the state its plugin writes after a password sign-in (the
// verification rows 2fa-<id> and 2fa-attempts-2fa-<id>, 600 s, the signed two_factor cookie, no
// session cookie), and /auth/two-factor with verifyTOTP or verifyBackupCode finishes it
// unchanged, sessionTwoFactorMarker marking the session. These names are better-auth's, not
// exported: sign-in.test.ts pins the hand-off, so a change in them fails closed.

/** The plugin's own twoFactorCookieMaxAge default, which auth.ts does not change. */
const TWO_FACTOR_SECONDS = 600;

/** Who may be signed in: the same accounts a password sign-in and currentSession let through. */
export type SignInRefusal = 'target.not_found' | 'target.deleted';

/**
 * Why `userId` may not be signed in, or its two-factor setting. A password sign-in needs an
 * auth_user (deletion removes it); currentSession then needs its local Person actor, not deleted.
 * A site ban is no refusal: a banned person signs in as today (to delete their account, B07 A4)
 * and authorize() refuses everything else.
 */
export async function signInState(userId: string): Promise<{ ok: true; twoFactor: boolean } | { ok: false; reason: SignInRefusal }> {
  const [row] = await db()
    .select({ twoFactorEnabled: authUser.twoFactorEnabled, deletedAt: actors.deletedAt, local: actors.local, kind: actors.kind })
    .from(authUser)
    .leftJoin(actors, eq(actors.userId, authUser.id))
    .where(eq(authUser.id, userId));
  if (!row?.local || row.kind !== 'Person') return { ok: false, reason: 'target.not_found' };
  if (row.deletedAt) return { ok: false, reason: 'target.deleted' };
  return { ok: true, twoFactor: row.twoFactorEnabled === true };
}

const Body = type({ userId: 'string.uuid' });

export const signInCompletion = () =>
  ({
    id: 'peblish-sign-in',
    endpoints: {
      completeSignIn: createAuthEndpoint.serverOnly({ method: 'POST', body: Body }, async (ctx) => {
        const state = await signInState(ctx.body.userId);
        if (!state.ok) throw new APIError('FORBIDDEN', { code: state.reason, message: 'This account cannot sign in' });
        const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
        if (!user) throw new APIError('FORBIDDEN', { code: 'target.not_found', message: 'This account cannot sign in' });
        if (state.twoFactor) {
          deleteSessionCookie(ctx, true);
          const cookie = ctx.context.createAuthCookie('two_factor', { maxAge: TWO_FACTOR_SECONDS });
          const identifier = `2fa-${generateRandomString(20)}`;
          const expiresAt = new Date(Date.now() + TWO_FACTOR_SECONDS * 1000);
          await ctx.context.internalAdapter.createVerificationValue({ value: user.id, identifier, expiresAt });
          await ctx.context.internalAdapter.createVerificationValue({ value: '0', identifier: `2fa-attempts-${identifier}`, expiresAt });
          await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
          return ctx.json({ twoFactor: true });
        }
        const session = await ctx.context.internalAdapter.createSession(user.id, false);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ twoFactor: false });
      }),
    },
  }) satisfies BetterAuthPlugin;
