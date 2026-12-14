import type { Uuid } from '@peblish/schema/ids';
import { type } from 'arktype';
import { eq } from 'drizzle-orm';
import { db } from '../db/read.ts';
import { authUser, authVerification } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { auth } from './auth.ts';
import { lockRow, putRow, sameHash, secretHash, sixDigits, typedCode } from './codes.ts';
import { localHandles } from './handles.ts';
import { sendMail } from './mail.ts';
import { attempt } from './throttle.ts';

// What a member without a password types where others type their password (deleting the
// account, two-factor on or off, adding a password, linking Google): a 6-digit code mailed to the
// account's address, bound to the session that asked and to the one action, for 10 minutes, used
// once, ended by 5 wrong codes. A new request replaces the code the session had for that action.

export const actionCodeActions = ['delete', 'two-factor-on', 'two-factor-off', 'add-password', 'link-google'] as const;
export type ActionCodeAction = (typeof actionCodeActions)[number];

export const ACTION_CODE_SECONDS = 10 * 60;
const MAX_WRONG = 5;

const Stored = type({ userId: 'string', codeHash: 'string', wrong: 'number' });

const identifier = (sessionId: Uuid, action: ActionCodeAction) => `peblish-action:${sessionId}:${action}`;
const codeHash = (sessionId: Uuid, action: ActionCodeAction, code: string) => secretHash('action-code', `${sessionId}:${action}:${code}`);

const what: Record<ActionCodeAction, string> = {
  delete: 'delete your account',
  'two-factor-on': 'turn on two-factor authentication',
  'two-factor-off': 'turn off two-factor authentication',
  'add-password': 'add a password',
  'link-google': 'link a Google account',
};

export type ActionCodeRequest = { userId: Uuid; sessionId: Uuid; action: ActionCodeAction; ip: string | null };

/** Mails a code for `action` to the account's address (awaited, so a failed send shows). `email`: where it went. */
export async function requestActionCode({
  userId,
  sessionId,
  action,
  ip,
}: ActionCodeRequest): Promise<{ ok: true; email: string } | { ok: false; reason: 'rate.limited' | 'mail.failed' | 'target.not_found' }> {
  if (!(await attempt('action-code', { ip, id: userId })).allowed) return { ok: false, reason: 'rate.limited' };
  const [user] = await db().select({ email: authUser.email }).from(authUser).where(eq(authUser.id, userId));
  if (!user) return { ok: false, reason: 'target.not_found' };
  const code = sixDigits();
  const stored: typeof Stored.infer = { userId, codeHash: await codeHash(sessionId, action, code), wrong: 0 };
  await writer().transaction(async (tx) => {
    await tx.delete(authVerification).where(eq(authVerification.identifier, identifier(sessionId, action)));
    await putRow(tx, identifier(sessionId, action), stored, ACTION_CODE_SECONDS);
  });
  const { host } = await localHandles();
  try {
    await sendMail(
      {
        to: user.email,
        subject: `Your ${host} code`,
        text: `Enter this code on ${host} to ${what[action]}:\n${code}\n\nIt works once, for 10 minutes. If you did not ask, someone signed in to your account did: sign out your other sessions under Settings, Security.\n`,
      },
      host,
    );
  } catch {
    return { ok: false, reason: 'mail.failed' };
  }
  return { ok: true, email: user.email };
}

export type ActionCodeRefusal = 'code.invalid' | 'code.expired' | 'rate.limited';

/** Checks and uses up the session's code for `action`. code.expired: none live (expired, used, 5 wrong, another session's). */
export async function checkActionCode({
  userId,
  sessionId,
  action,
  code,
  ip,
}: ActionCodeRequest & { code: string }): Promise<{ ok: true } | { ok: false; reason: ActionCodeRefusal }> {
  if (!(await attempt('action-check', { ip, id: userId })).allowed) return { ok: false, reason: 'rate.limited' };
  const expected = await codeHash(sessionId, action, typedCode(code));
  return writer().transaction(async (tx): Promise<{ ok: true } | { ok: false; reason: ActionCodeRefusal }> => {
    const row = await lockRow(tx, identifier(sessionId, action));
    if (!row) return { ok: false, reason: 'code.expired' };
    const stored = Stored.assert(row.value);
    if (stored.userId !== userId) return { ok: false, reason: 'code.expired' };
    if (sameHash(stored.codeHash, expected)) {
      await tx.delete(authVerification).where(eq(authVerification.id, row.id));
      return { ok: true };
    }
    const wrong = stored.wrong + 1;
    if (wrong >= MAX_WRONG) await tx.delete(authVerification).where(eq(authVerification.id, row.id));
    else
      await tx
        .update(authVerification)
        .set({ value: JSON.stringify({ ...stored, wrong }) })
        .where(eq(authVerification.id, row.id));
    return { ok: false, reason: 'code.invalid' };
  });
}

/** Whether the account has a password (a credential row with one). */
export async function hasPassword(userId: Uuid): Promise<boolean> {
  const account = await (await (await auth()).$context).internalAdapter.findCredentialAccount(userId);
  return Boolean(account?.password);
}

/** The member's confirmation: the password when the account has one, else an emailed action code. */
export type Confirmation = { password: string } | { code: string };

/**
 * Checks a confirmation for `action` in core, so no page can skip it: an account with a password
 * must give the password (throttled as 'password', a right one refunded), one without must give
 * the session's action code. The other kind is refused as wrong.
 */
export async function confirmAction(
  request: ActionCodeRequest & { confirmation: Confirmation },
): Promise<{ ok: true } | { ok: false; reason: ActionCodeRefusal | 'password.wrong' }> {
  const { userId, ip, confirmation } = request;
  const context = await (await auth()).$context;
  const account = await context.internalAdapter.findCredentialAccount(userId);
  if (account?.password) {
    if (!('password' in confirmation)) return { ok: false, reason: 'password.wrong' };
    const counted = await attempt('password', { ip, id: userId });
    if (!counted.allowed) return { ok: false, reason: 'rate.limited' };
    if (!(await context.password.verify({ hash: account.password, password: confirmation.password })))
      return { ok: false, reason: 'password.wrong' };
    await counted.refund();
    return { ok: true };
  }
  if (!('code' in confirmation)) return { ok: false, reason: 'code.invalid' };
  return checkActionCode({ ...request, code: confirmation.code });
}
