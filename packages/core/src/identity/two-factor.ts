import { createOTP } from '@better-auth/utils/otp';
import { PASSWORD_MAX } from '@peblish/schema/identity';
import type { Uuid } from '@peblish/schema/ids';
import { APIError } from 'better-auth/api';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '../db/read.ts';
import { authSession, authTwoFactor, authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { checkActionCode, hasPassword, type ActionCodeAction } from './action-code.ts';
import { revokeAllTokens, revokeElevatedTokens } from './api-tokens.ts';
import { auth, type Auth } from './auth.ts';
import { isAdminAccount, isLastUsableAdmin, lastUsableAdmin, takeAdminsLock } from './last-admin.ts';
import { sessionPassedTwoFactor } from './second-factor.ts';
import { markSession, sessionIdOf } from './session-two-factor.ts';
import { ownedSetup, recordSetupOwner, revealKey } from './totp-setup.ts';

// The security page's TOTP setup is three server-rendered steps (scan, confirm, save codes),
// so the page can show a setup better-auth started (enableTwoFactor, unverified) and, once,
// the recovery codes after confirming. These read better-auth's own two-factor row.
//
// The setup and the reveal belong to one session (B07 A2): the one that confirmed the password
// to start it sees the key and may confirm it, and the codes show only to the session that
// confirmation hands out. Another session of the account sees neither. Ownership is bound to
// the setup's secret (totp-setup.ts, review 2 AN2). Both are kept as better-auth verification
// values, which it deletes once expired.

/**
 * How a member confirms turning two-factor on or off: the password (a string), or for an account
 * without one (signed up with an emailed code or Google) the session's emailed action code
 * (action-code.ts). better-auth's allowPasswordless (auth.ts) drops its own password check only for
 * an account with no password, so each kind is checked here and fails closed: a password for an
 * account without one is refused, and a code for an account with one still meets better-auth's
 * password check. A refused code throws an APIError whose code is the refusal (code.invalid,
 * code.expired, rate.limited).
 */
export type TwoFactorConfirmation = string | { code: string; ip: string | null };

async function confirmed(
  confirmation: TwoFactorConfirmation,
  request: { userId: Uuid; sessionId: Uuid; action: ActionCodeAction },
): Promise<{ password?: string }> {
  if (typeof confirmation === 'string') {
    if (!(await hasPassword(request.userId))) throw new APIError('BAD_REQUEST', { code: 'INVALID_PASSWORD', message: 'Invalid password' });
    return { password: confirmation };
  }
  const checked = await checkActionCode({ ...request, code: confirmation.code, ip: confirmation.ip });
  if (!checked.ok) throw new APIError('BAD_REQUEST', { code: checked.reason, message: 'The emailed code was refused' });
  return {};
}

/**
 * Starts a TOTP setup for the session after checking the password or action code
 * (TwoFactorConfirmation; better-auth's enableTwoFactor, which makes a new unconfirmed secret each
 * time), and gives it to that session alone: the owner is recorded for the secret this call made.
 * Throws better-auth's APIError for a wrong password or code.
 */
export async function startTotpSetup(sessionId: Uuid, userId: Uuid, headers: Headers, confirmation: TwoFactorConfirmation): Promise<void> {
  const instance = await auth();
  const proof = await confirmed(confirmation, { userId, sessionId, action: 'two-factor-on' });
  const started = await instance.api.enableTwoFactor({ body: { ...proof, method: 'totp' }, headers });
  if (started.method !== 'totp') throw new Error('enableTwoFactor started no TOTP setup');
  await recordSetupOwner(await instance.$context, userId, sessionId, started.totpURI);
}

/** The authenticator URI and key of a setup this session started and has not confirmed yet. */
export async function pendingTotp(userId: Uuid, sessionId: Uuid, email: string): Promise<{ uri: string; key: string } | null> {
  const instance = await auth();
  const setup = await ownedSetup(await instance.$context, userId, sessionId);
  if (!setup) return null;
  const issuer = instance.options.appName ?? 'peblish';
  return { uri: createOTP(setup.secret).url(issuer, email), key: setup.key };
}

/**
 * Confirms the session's started TOTP setup with a code from the app (the security page's
 * step 2). Only a setup this session started and not yet confirmed can be, so a code posted
 * again later, or from another session, shows nothing. The guard in totp-setup.ts, which
 * every verify call passes, enforces that and does the rest: the session is replaced with one
 * that passed two-factor, every other session is signed out (B07 A1: one signed in with the
 * password alone must not carry on as the account of someone with a second factor), and the
 * replacement's next page view shows the recovery codes. Returns better-auth's Set-Cookie
 * values, or null when there was no setup to confirm.
 */
export async function confirmTotpSetup(userId: Uuid, sessionId: Uuid, headers: Headers, code: string): Promise<string[] | null> {
  const instance = await auth();
  if (!(await ownedSetup(await instance.$context, userId, sessionId))) return null;
  // Turning two-factor off revokes these in the same transaction (turnOffTwoFactor); revoking again here, before
  // two-factor is on again, also catches any made since in a session still marked as having passed it.
  await revokeElevatedTokens(userId);
  const { headers: answer } = await instance.api.verifyTOTP({ body: { code }, headers, returnHeaders: true });
  return answer.getSetCookie();
}

/** The recovery codes if a reveal is pending for this session, consuming it: they are shown once. */
export async function takeRecoveryCodes(userId: Uuid, sessionId: Uuid): Promise<string[] | null> {
  const instance = await auth();
  const { internalAdapter } = await instance.$context;
  const reveal = await internalAdapter.consumeVerificationValue(revealKey(sessionId));
  if (reveal?.value !== userId) return null;
  const { backupCodes } = await instance.api.viewBackupCodes({ body: { userId } });
  return backupCodes;
}

const refusal = (code: string, message: string) => new APIError('BAD_REQUEST', { code, message });

/**
 * The confirmation for turning two-factor off, checked before anything is written or locked: the
 * password against its hash (an account without one is refused), or for an account without a password
 * the session's emailed code, spent here (a code for an account with a password is refused, as
 * better-auth's own check would). Returns what better-auth's disable is then given.
 */
async function confirmedForOff(
  confirmation: TwoFactorConfirmation,
  request: { userId: Uuid; sessionId: Uuid },
): Promise<{ password?: string }> {
  const context = await (await auth()).$context;
  const account = await context.internalAdapter.findCredentialAccount(request.userId);
  const wrongPassword = () => refusal('INVALID_PASSWORD', 'Invalid password');
  if (typeof confirmation === 'string') {
    // Longer than any password can be: refused before it is hashed.
    if (confirmation.length > PASSWORD_MAX) throw wrongPassword();
    if (!account?.password || !(await context.password.verify({ hash: account.password, password: confirmation }))) throw wrongPassword();
    return { password: confirmation };
  }
  if (account?.password) throw wrongPassword();
  const checked = await checkActionCode({ ...request, action: 'two-factor-off', code: confirmation.code, ip: confirmation.ip });
  if (!checked.ok) throw refusal(checked.reason, 'The emailed code was refused');
  return {};
}

/**
 * Turns two-factor off, once the password or the action code (TwoFactorConfirmation) is checked, and
 * revokes every API token the account made in a session that passed two-factor: a token keeps no admin
 * power through two-factor going off and on again. Returns better-auth's Set-Cookie values; throws an
 * APIError for a wrong password or code, and then changes nothing.
 *
 * The last usable admin is refused (APIError code admin.last; last-admin.ts), first by a plain read so no
 * password or code is spent, then again under the admins lock, which an admin's change takes (its wait
 * bounded: admin.busy). So that no connection is held while the lock is, the change is written here, in
 * the lock's transaction, as better-auth's disable writes it (two_factor_enabled off, the two_factor row
 * gone) with the tokens revoked; better-auth's disable runs after, outside the lock, finding it done, to
 * replace the session and its cookie and forget a trusted device.
 */
export async function turnOffTwoFactor(userId: Uuid, headers: Headers, confirmation: TwoFactorConfirmation): Promise<string[]> {
  const instance = await auth();
  const session = await instance.api.getSession({ headers });
  if (session?.user.id !== userId) throw new APIError('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'Unauthorized' });
  const lastAdmin = () => refusal('admin.last', 'The last usable admin cannot turn two-factor off');
  if (await lastUsableAdmin(userId)) throw lastAdmin();
  const proof = await confirmedForOff(confirmation, { userId, sessionId: session.session.id });
  const busy = () => refusal('admin.busy', 'Another admin change is under way');
  await writer().transaction(async (t) => {
    const admin = await isAdminAccount(t, userId);
    if (admin) {
      if (!(await takeAdminsLock(t))) throw busy();
      if (await isLastUsableAdmin(t, userId)) throw lastAdmin();
    }
    // A member takes no lock, so the write itself re-checks: a grant that committed since the read (it needs
    // two-factor on, and holds this row while it decides) leaves an admin, whom only the locked path may change.
    const written = await t
      .update(authUser)
      .set({ twoFactorEnabled: false, updatedAt: new Date() })
      .where(admin ? eq(authUser.id, userId) : and(eq(authUser.id, userId), ne(authUser.role, 'admin')))
      .returning({ id: authUser.id });
    if (written.length === 0) throw busy();
    await t.delete(authTwoFactor).where(eq(authTwoFactor.userId, userId));
    await revokeElevatedTokens(userId, t);
  });
  const { headers: answer } = await instance.api.disableTwoFactor({ body: proof, headers, returnHeaders: true });
  return answer.getSetCookie();
}

/** Whether better-auth will take `password` as a new one (its length bounds, auth.ts). */
const acceptable = (context: Awaited<Auth['$context']>, password: string) =>
  password.length >= context.password.config.minPasswordLength && password.length <= context.password.config.maxPasswordLength;

/**
 * better-auth's password change, ending every other session and revoking every API token of the
 * account. better-auth's writes and the revoke cannot share a transaction, so the revoke goes first,
 * once the current password and the new one are known good: a change that then fails leaves the
 * tokens revoked, and a mistyped password revokes nothing. It runs again once the change is made
 * and the old sessions are gone, so no token made in between survives. The session it hands back keeps this
 * one's two-factor mark (session-two-factor.ts; the old mark goes with the old session). Returns
 * better-auth's Set-Cookie values; throws its APIError for a wrong or unacceptable password.
 */
export async function changePasswordAs(sessionId: Uuid, headers: Headers, passwords: { current: string; next: string }): Promise<string[]> {
  // A current password longer than any password can be is wrong, refused before it is hashed (here or by better-auth).
  if (passwords.current.length > PASSWORD_MAX) throw new APIError('BAD_REQUEST', { code: 'INVALID_PASSWORD', message: 'Invalid password' });
  const passed = await sessionPassedTwoFactor(sessionId);
  const instance = await auth();
  const context = await instance.$context;
  const [session] = await db().select({ userId: authSession.userId }).from(authSession).where(eq(authSession.id, sessionId));
  const account = session ? await context.internalAdapter.findCredentialAccount(session.userId) : null;
  if (
    session &&
    account?.password &&
    acceptable(context, passwords.next) &&
    (await context.password.verify({ hash: account.password, password: passwords.current }))
  )
    await revokeAllTokens(session.userId);
  const { headers: answer, response } = await instance.api.changePassword({
    body: { currentPassword: passwords.current, newPassword: passwords.next, revokeOtherSessions: true },
    headers,
    returnHeaders: true,
  });
  if (session) await revokeAllTokens(session.userId);
  const replacement = response.token ? await sessionIdOf(response.token) : null;
  if (passed && replacement) await markSession(replacement);
  return answer.getSetCookie();
}

/**
 * better-auth's password reset by the mailed link's token, which ends every session (auth.ts) and
 * revokes every API token of the account. As in changePasswordAs the revoke goes first, once the
 * token and the new password are known good, so a reset that then fails leaves the tokens revoked,
 * and again once the reset is made and the sessions are gone.
 * Throws better-auth's APIError for an unknown or expired token or an unacceptable password.
 */
export async function resetPasswordWithToken(token: string, password: string): Promise<void> {
  const instance = await auth();
  const context = await instance.$context;
  // better-auth's own identifier for a reset token (its resetPassword reads the same row).
  const pending = await context.internalAdapter.findVerificationValue(`reset-password:${token}`);
  if (pending && pending.expiresAt > new Date() && acceptable(context, password)) await revokeAllTokens(pending.value);
  await instance.api.resetPassword({ body: { token, newPassword: password } });
  // The row is gone now; the reset succeeding shows it was this token's.
  if (pending) await revokeAllTokens(pending.value);
}
