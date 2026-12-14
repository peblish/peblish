import { PASSWORD_MAX, PASSWORD_MIN } from '@peblish/schema/identity';
import type { Uuid } from '@peblish/schema/ids';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/read.ts';
import { authAccount, authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { checkActionCode, type ActionCodeRefusal } from './action-code.ts';
import { auth, authErrorCode } from './auth.ts';
import { GOOGLE } from './google-links.ts';
import { idTokenEmail } from './google-token.ts';

// The security page's Sign-in methods: the email (always on: a code or a link whenever asked),
// a linked Google account, and a password, which an account made with Google or an emailed code
// may add.

export type SignInMethods = { email: string; hasPassword: boolean; google: { email: string } | null };

export async function signInMethods(userId: Uuid): Promise<SignInMethods> {
  const rows = await db()
    .select({ email: authUser.email, providerId: authAccount.providerId, password: authAccount.password, idToken: authAccount.idToken })
    .from(authUser)
    .leftJoin(authAccount, eq(authAccount.userId, authUser.id))
    .where(eq(authUser.id, userId));
  const email = rows[0]?.email ?? '';
  const google = rows.find((row) => row.providerId === GOOGLE);
  return {
    email,
    hasPassword: rows.some((row) => row.providerId === 'credential' && row.password),
    google: google ? { email: idTokenEmail(google.idToken) ?? email } : null,
  };
}

/** Unlinks the account's Google login. The email stays a way in, so this never locks anyone out. */
export async function unlinkGoogle(userId: Uuid): Promise<void> {
  await writer()
    .delete(authAccount)
    .where(and(eq(authAccount.userId, userId), eq(authAccount.providerId, GOOGLE)));
}

/**
 * Gives an account without a password one (better-auth's setPassword, with the request's session),
 * confirmed with the session's add-password action code. The length is checked before the code is
 * used up. Returns better-auth's Set-Cookie values.
 */
export async function addPassword(input: {
  userId: Uuid;
  sessionId: Uuid;
  headers: Headers;
  password: string;
  code: string;
  ip: string | null;
}): Promise<
  | { ok: true; cookies: string[] }
  | { ok: false; reason: ActionCodeRefusal | 'password.too_short' | 'password.too_long' | 'password.already_set' }
> {
  if (input.password.length < PASSWORD_MIN) return { ok: false, reason: 'password.too_short' };
  if (input.password.length > PASSWORD_MAX) return { ok: false, reason: 'password.too_long' };
  const checked = await checkActionCode({
    userId: input.userId,
    sessionId: input.sessionId,
    action: 'add-password',
    code: input.code,
    ip: input.ip,
  });
  if (!checked.ok) return checked;
  try {
    const { headers } = await (
      await auth()
    ).api.setPassword({ body: { newPassword: input.password }, headers: input.headers, returnHeaders: true });
    return { ok: true, cookies: headers.getSetCookie() };
  } catch (error) {
    if (authErrorCode(error) === 'PASSWORD_ALREADY_SET') return { ok: false, reason: 'password.already_set' };
    throw error;
  }
}
