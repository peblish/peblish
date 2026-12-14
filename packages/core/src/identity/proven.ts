import type { Uuid } from '@peblish/schema/ids';
import { eq } from 'drizzle-orm';
import { authUser } from '../db/tables/auth.ts';
import type { Queryable } from '../db/read.ts';
import type { WriteTx } from '../db/write.ts';
import { registrationSettings } from '../registration/settings.ts';
import { createPending, type PendingSignUp } from './pending.ts';
import { claimUnverified } from './pre-claim.ts';

// What a proven address leads to, shared by the emailed challenge (proof.ts) and Google
// (google.ts). Decided when the proof is checked, not when it was asked for.

export type Proven =
  /** An account uses the address: sign it in with completeSignIn(userId). `wiped`: it was unverified and lost its other ways in (pre-claim.ts); tell the member. */
  | { kind: 'member'; userId: Uuid; wiped: boolean; redirect: string | null; cookies: string[] }
  /** No account uses it and sign-up is on: the pending_signup cookie is in `cookies`; go to the Finish step. */
  | { kind: 'new'; redirect: string | null; cookies: string[] }
  /** No account uses it and sign-up is off. */
  | { kind: 'paused'; email: string; cookies: string[] };

/** The account using `email`, or null. */
export async function userByEmail(q: Queryable, email: string): Promise<Uuid | null> {
  const [row] = await q.select({ id: authUser.id }).from(authUser).where(eq(authUser.email, email.toLowerCase()));
  return row?.id ?? null;
}

/** Settles a proven address inside the proof's transaction: claims an unverified account, or keeps a pending sign-up. */
export async function settleProof(tx: WriteTx, proof: PendingSignUp & { redirect: string | null }): Promise<Proven> {
  const email = proof.email.toLowerCase();
  const userId = await userByEmail(tx, email);
  if (userId) return { kind: 'member', userId, wiped: await claimUnverified(tx, userId), redirect: proof.redirect, cookies: [] };
  if (!(await registrationSettings(tx)).enabled) return { kind: 'paused', email, cookies: [] };
  const { redirect, ...pending } = proof;
  return { kind: 'new', redirect, cookies: [await createPending(tx, { ...pending, email })] };
}
