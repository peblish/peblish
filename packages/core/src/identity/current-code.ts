import type { Uuid } from '@peblish/schema/ids';
import { symmetricDecrypt } from 'better-auth/crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Queryable } from '../db/read.ts';
import { authTwoFactor } from '../db/tables/auth.ts';
import { auth } from './auth.ts';
import { claimTotpStep, totpStepOf } from './totp-replay.ts';

// A code from the authenticator app, asked for at the moment of an action (an admin-capable API token,
// api-tokens.ts) rather than taken from the session's sign-in:
// - one code is good once: the step is claimed in totp_steps, which the sign-in replay guard shares
//   (totp-replay.ts), so a code used to sign in is not good here, nor the other way round;
// - an account whose second factor the sign-in challenge has locked is refused while the lock lasts, but a
//   code here never counts towards that lockout or resets it: wrong codes here are bounded by the caller's own
//   budget (the token form spends 'api-token' on every attempt);
// - an authenticator code only: recovery codes are not taken.

export type CodeCheck = 'ok' | 'invalid' | 'locked';

/**
 * Checks `code` against the account's confirmed two-factor and claims its step, through `q` (the caller's
 * transaction when it holds the user's row locked). It writes nothing else.
 */
export async function checkCurrentCode(q: Queryable, userId: Uuid, code: string | undefined, now = new Date()): Promise<CodeCheck> {
  const given = (code ?? '').replace(/\s/g, '');
  const [row] = await q
    .select({ secret: authTwoFactor.secret, lockedUntil: authTwoFactor.lockedUntil })
    .from(authTwoFactor)
    .where(and(eq(authTwoFactor.userId, userId), sql`${authTwoFactor.verified} is not false`))
    .orderBy(sql`${authTwoFactor.id} desc`)
    .limit(1);
  if (!row) return 'invalid';
  if (row.lockedUntil && row.lockedUntil.getTime() > now.getTime()) return 'locked';
  if (given === '') return 'invalid';
  const { secretConfig } = await (await auth()).$context;
  const step = await totpStepOf(await symmetricDecrypt({ key: secretConfig, data: row.secret }), given, now.getTime());
  if (step === null || !(await claimTotpStep(userId, step, q))) return 'invalid';
  return 'ok';
}
