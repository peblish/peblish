import { type } from 'arktype';
import { eq } from 'drizzle-orm';
import { db } from '../db/read.ts';
import { authVerification } from '../db/tables/auth.ts';
import type { WriteTx } from '../db/write.ts';
import { putRow, randomId, takeRow } from './codes.ts';
import { readOwnCookie, setOwnCookie } from './cookies.ts';

// A proven address with no account yet, waiting for its Finish step (handle, date of birth,
// terms, invite): a row in better-auth's verification table for 30 minutes, bound to the browser
// by the signed pending_signup cookie. Not a better-auth session: a user with no actor counts as
// signed out anyway (session.ts). registerPasswordless (registration/register.ts) consumes it.

export const PENDING_SECONDS = 30 * 60;

const Pending = type({
  email: 'string',
  via: "'email' | 'google'",
  /** The Google account that proved it, linked to the new account. */
  google: type({ sub: 'string', name: 'string | null', idToken: 'string' }).or('null'),
  /** The invite code the sign-up page carried, to prefill the Finish step. */
  invite: 'string | null',
});
export type PendingSignUp = typeof Pending.infer;

const identifier = (id: string) => `peblish-signup:${id}`;

/** Keeps a proven address for its Finish step; the Set-Cookie value that binds it to this browser. */
export async function createPending(tx: WriteTx, pending: PendingSignUp): Promise<string> {
  const id = randomId();
  await putRow(tx, identifier(id), Pending.assert(pending), PENDING_SECONDS);
  return setOwnCookie('pending_signup', id, PENDING_SECONDS);
}

/** The pending sign-up this browser's cookie names, with its row id; null when there is none or it expired. */
export async function pendingSignUp(headers: Headers): Promise<{ id: string; pending: PendingSignUp } | null> {
  const id = await readOwnCookie(headers, 'pending_signup');
  if (!id) return null;
  const [row] = await db()
    .select({ value: authVerification.value, expiresAt: authVerification.expiresAt })
    .from(authVerification)
    .where(eq(authVerification.identifier, identifier(id)));
  if (!row || row.expiresAt <= new Date()) return null;
  return { id, pending: Pending.assert(JSON.parse(row.value)) };
}

/** What the Finish page shows: the proven address, how it was proven, the Google name and the carried invite. */
export async function readPendingSignUp(
  headers: Headers,
): Promise<{ email: string; via: PendingSignUp['via']; googleName: string | null; invite: string | null } | null> {
  const found = await pendingSignUp(headers);
  if (!found) return null;
  const { email, via, google, invite } = found.pending;
  return { email, via, googleName: google?.name ?? null, invite };
}

/** Consumes the pending sign-up `id` inside the registration's transaction; null when it is gone. */
export async function takePending(tx: WriteTx, id: string): Promise<PendingSignUp | null> {
  const value = await takeRow(tx, identifier(id));
  return value === null ? null : Pending.assert(value);
}
