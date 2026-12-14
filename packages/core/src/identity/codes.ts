import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import { authVerification } from '../db/tables/auth.ts';
import type { WriteTx } from '../db/write.ts';
import { derivedKey } from './auth.ts';

// Shared by the emailed sign-in challenge (proof.ts), the action codes (action-code.ts), the
// pending sign-up (pending.ts) and the Google state (google.ts): random ids and codes, their
// HMACs (only those are stored), and our rows in better-auth's verification table, which we
// read and write ourselves so a check and its consumption share one transaction and row lock.

/** A random id for a row and the cookie or link that names it: 18 bytes, base64url. */
export const randomId = () => randomBytes(18).toString('base64url');

/** A 6-digit code, leading zeros kept. */
export const sixDigits = () => String(randomInt(1_000_000)).padStart(6, '0');

/** What was typed as a code, without spaces. */
export const typedCode = (input: string) => input.replace(/\s/g, '');

/** HMAC-SHA-256 of `value` under a key derived for `purpose`, base64url. */
export async function secretHash(purpose: string, value: string): Promise<string> {
  return createHmac('sha256', await derivedKey(purpose))
    .update(value)
    .digest('base64url');
}

/** Compares two hashes in constant time. */
export function sameHash(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Our row `identifier` while it is live, locked FOR UPDATE, as its parsed JSON value; null when gone or expired. */
export async function lockRow(tx: WriteTx, identifier: string): Promise<{ id: string; value: unknown } | null> {
  const [row] = await tx
    .select({ id: authVerification.id, value: authVerification.value })
    .from(authVerification)
    .where(and(eq(authVerification.identifier, identifier), gt(authVerification.expiresAt, sql`now()`)))
    .for('update');
  return row ? { id: row.id, value: JSON.parse(row.value) as unknown } : null;
}

/** Our row `identifier` while it is live, deleted as it is read (single use); null when gone or expired. */
export async function takeRow(tx: WriteTx, identifier: string): Promise<unknown> {
  const [row] = await tx
    .delete(authVerification)
    .where(and(eq(authVerification.identifier, identifier), gt(authVerification.expiresAt, sql`now()`)))
    .returning({ value: authVerification.value });
  return row ? (JSON.parse(row.value) as unknown) : null;
}

/** Writes our row `identifier` with a JSON value for `seconds`. */
export async function putRow(tx: WriteTx, identifier: string, value: object, seconds: number): Promise<void> {
  await tx.insert(authVerification).values({ identifier, value: JSON.stringify(value), expiresAt: new Date(Date.now() + seconds * 1000) });
}
