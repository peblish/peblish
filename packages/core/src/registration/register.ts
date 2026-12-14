import { PASSWORD_MAX, PASSWORD_MIN } from '@peblish/schema/identity';
import type { Uuid } from '@peblish/schema/ids';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { newRsaKeyPair } from '../actor-keys.ts';
import { authorize } from '../authz/authorize.ts';
import { systemPrincipal } from '../authz/system.ts';
import { db } from '../db/read.ts';
import { inviteUses, invites } from '../db/tables/site.ts';
import { insertAccount } from '../identity/accounts.ts';
import { auth } from '../identity/auth.ts';
import { clearOwnCookie } from '../identity/cookies.ts';
import { googleOwner, lockGoogleLinks } from '../identity/google-links.ts';
import { pendingSignUp, takePending } from '../identity/pending.ts';
import { refusedAsResult, type Result } from '../identity/result.ts';
import { completeSignIn } from '../identity/sign-in.ts';
import { defineMutation } from '../tx/mutation.ts';
import { Refused } from '../tx/refused.ts';

/**
 * Creates the account the policy allowed, in one transaction: auth user and credential,
 * Person actor and keypair, the 16+ declaration, the invite use (the chain: invite_uses links
 * the new actor to the invite, whose created_by is the referrer). The recheck re-runs the
 * policy with the invite row locked, so a revoke, the kill switch or the cap that changed
 * since authorize() is honoured.
 *
 * With `pendingId` (registerPasswordless) the address was proven: the pending sign-up is
 * consumed here, so a refusal leaves it for another try; the account has no password, its email
 * counts as verified, and the Google account that proved it is linked when it is still free (one
 * that was linked to another account meanwhile is left out: the address is proven all the same).
 */
export const registerAccount = defineMutation({
  action: 'account.register',
  emits: ['actor.created', 'account.registered'],
  recheck: true,
  async run(
    t,
    grant,
    input:
      | { passwordHash: string; keys: { publicKeyPem: string; privateKeyPem: string } }
      | { pendingId: string; keys: { publicKeyPem: string; privateKeyPem: string } },
  ) {
    const { authority, subject } = grant;
    if (authority.kind !== 'system' || !authority.ref) throw new TypeError('account.register needs the invite as its authority ref');
    const inviteId = authority.ref;
    const pending = 'pendingId' in input ? await takePending(t.db, input.pendingId) : null;
    if ('pendingId' in input && pending?.email !== subject.email) throw new Refused('account.register', 'signup.expired');
    let google = pending?.google ?? null;
    if (google) {
      await lockGoogleLinks(t.db);
      if (await googleOwner(t.db, google.sub)) google = null;
    }
    const account = await insertAccount(t.db, 'account.register', {
      name: subject.name,
      email: subject.email,
      passwordHash: 'passwordHash' in input ? input.passwordHash : null,
      google,
      keys: input.keys,
      role: 'user',
      emailVerified: pending !== null,
    });
    // One statement guards the count; the recheck already holds the row, so this only fails on a bug.
    const used = await t.db
      .update(invites)
      .set({ useCount: sql`${invites.useCount} + 1` })
      .where(
        and(
          eq(invites.id, inviteId),
          isNull(invites.revokedAt),
          lt(invites.useCount, invites.maxUses),
          or(isNull(invites.expiresAt), gt(invites.expiresAt, sql`now()`)),
        ),
      )
      .returning({ id: invites.id });
    if (used.length === 0) throw new Refused('account.register', 'invite.exhausted');
    await t.db.insert(inviteUses).values({ inviteId, actorId: account.actorId });
    await t.emit({ type: 'actor.created', v: 1, actorId: account.actorId, kind: 'Person', local: true });
    await t.emit({ type: 'account.registered', v: 1, actorId: account.actorId, userId: account.userId, inviteId });
    return account;
  },
});

export type RegisterInput = {
  inviteCode: string;
  name: string;
  email: string;
  password: string;
  /** Computed by the caller from a date of birth that goes no further; null when none was given. */
  age: number | null;
};

export type RegisterResult = Result<{ userId: Uuid; actorId: Uuid; email: string }>;

/** better-auth's own hasher (scrypt), so its sign-in and password change verify the hash. */
export async function hashPassword(password: string): Promise<string> {
  const context = await (await auth()).$context;
  return context.password.hash(password);
}

/**
 * Sign-up as the instance (systemPrincipal 'registration'). The password hash and the
 * keypair are computed before the transaction opens, to keep it short. Signing in and the
 * verification email follow in the caller, after the commit.
 */
export async function register(input: RegisterInput): Promise<RegisterResult> {
  if (input.password.length < PASSWORD_MIN) return { ok: false, reason: 'password.too_short' };
  if (input.password.length > PASSWORD_MAX) return { ok: false, reason: 'password.too_long' };
  const email = input.email.trim().toLowerCase();
  const principal = await systemPrincipal(db(), 'registration');
  const decision = await authorize('account.register', principal, {
    inviteCode: input.inviteCode,
    name: input.name,
    email,
    age: input.age,
  });
  if (!decision.ok) return decision;
  const [passwordHash, keys] = await Promise.all([hashPassword(input.password), newRsaKeyPair()]);
  return refusedAsResult(async () => ({ ...(await registerAccount(decision.grant, { passwordHash, keys })), email }));
}

export type PasswordlessInput = {
  /** The browser's request headers: its pending_signup cookie, and the device and address the session records. */
  headers: Headers;
  name: string;
  age: number | null;
  /** Typed on the Finish step (prefilled with the invite the sign-up carried); '' when none. */
  inviteCode: string;
};

/**
 * Sign-up after an emailed code or link, or Google, proved the address (the Finish step). The
 * same policy as register (invite, cap, kill switch, 16+, name and address free) for the address
 * the pending sign-up holds, and no password. Once created the account is signed in
 * (completeSignIn), so `cookies` holds the session cookie and removes the pending_signup one.
 * signup.expired: the pending sign-up is gone (30 minutes, or used).
 */
export async function registerPasswordless(
  input: PasswordlessInput,
): Promise<Result<{ userId: Uuid; actorId: Uuid; email: string; cookies: string[] }>> {
  const found = await pendingSignUp(input.headers);
  if (!found) return { ok: false, reason: 'signup.expired' };
  const { email } = found.pending;
  const principal = await systemPrincipal(db(), 'registration');
  const decision = await authorize('account.register', principal, {
    inviteCode: input.inviteCode,
    name: input.name,
    email,
    age: input.age,
  });
  if (!decision.ok) return decision;
  const keys = await newRsaKeyPair();
  const created = await refusedAsResult(() => registerAccount(decision.grant, { pendingId: found.id, keys }));
  if (!created.ok) return created;
  const signedIn = await completeSignIn(created.userId, input.headers);
  if (!signedIn.ok) return signedIn;
  return {
    ok: true,
    userId: created.userId,
    actorId: created.actorId,
    email,
    cookies: [await clearOwnCookie('pending_signup'), ...signedIn.cookies],
  };
}
