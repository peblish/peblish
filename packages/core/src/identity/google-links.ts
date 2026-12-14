import type { Uuid } from '@peblish/schema/ids';
import { and, eq, sql } from 'drizzle-orm';
import { authAccount } from '../db/tables/auth.ts';
import type { WriteTx } from '../db/write.ts';

// Linked Google accounts: auth_account rows with provider_id 'google' and account_id the Google
// subject (sub). Nothing in the schema keeps one sub to one account (no unique index, and no
// migration for one), so every check-and-insert takes this one transaction lock first: two
// links of one sub, or two subs for one account, cannot both pass.

export const GOOGLE = 'google';

export async function lockGoogleLinks(tx: WriteTx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('peblish.google-links'))`);
}

/** The account a Google subject is linked to, or null. Call under lockGoogleLinks. */
export async function googleOwner(tx: WriteTx, sub: string): Promise<Uuid | null> {
  const [row] = await tx
    .select({ userId: authAccount.userId })
    .from(authAccount)
    .where(and(eq(authAccount.providerId, GOOGLE), eq(authAccount.accountId, sub)));
  return row?.userId ?? null;
}

/** Whether the account has a Google login linked. */
export async function hasGoogle(tx: WriteTx, userId: Uuid): Promise<boolean> {
  const [row] = await tx
    .select({ id: authAccount.id })
    .from(authAccount)
    .where(and(eq(authAccount.userId, userId), eq(authAccount.providerId, GOOGLE)));
  return row !== undefined;
}

/** Links `sub` to `userId`, replacing the account's earlier Google link. Call under lockGoogleLinks, after googleOwner. */
export async function linkGoogle(tx: WriteTx, userId: Uuid, google: { sub: string; idToken: string }): Promise<void> {
  await tx.delete(authAccount).where(and(eq(authAccount.userId, userId), eq(authAccount.providerId, GOOGLE)));
  await tx.insert(authAccount).values({ userId, providerId: GOOGLE, accountId: google.sub, idToken: google.idToken });
}
