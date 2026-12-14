import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { db } from '../db/read.ts';
import { authAccount, authUser, authVerification } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { inviteUses } from '../db/tables/site.ts';
import { createPending, type PendingSignUp } from '../identity/pending.ts';
import { currentSession } from '../identity/session.ts';
import { cookieJar } from '../testing/cookie-jar.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedInvite, seedLocalInstance } from '../testing/seed-a.ts';
import { registerPasswordless } from './register.ts';

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
});

/** A browser holding a proven address waiting for its Finish step. */
async function proven(pending: Partial<PendingSignUp> = {}) {
  const cookie = await writer().transaction((tx) =>
    createPending(tx, { email: 'ana@example.test', via: 'email', google: null, invite: null, ...pending }),
  );
  return cookieJar([cookie]);
}

async function invite() {
  const andrew = await seedAccount('andrew', { role: 'admin' });
  return (await seedInvite(andrew.actorId, { maxUses: 5 })).code;
}

test('a proven address becomes an account without a password, verified, and signed in', async () => {
  const inviteCode = await invite();
  const jar = await proven();
  const result = await registerPasswordless({ headers: jar.headers(), name: 'ana', age: 30, inviteCode });
  if (!result.ok) throw new Error(result.reason);
  expect(await db().select().from(authAccount).where(eq(authAccount.userId, result.userId))).toEqual([]);
  const [user] = await db().select().from(authUser).where(eq(authUser.id, result.userId));
  expect(user).toMatchObject({ email: 'ana@example.test', emailVerified: true });
  expect(await db().select().from(inviteUses).where(eq(inviteUses.actorId, result.actorId))).toHaveLength(1);
  jar.apply(result.cookies);
  expect(jar.has('pending_signup')).toBe(false);
  expect((await currentSession(jar.headers()))?.view.name).toBe('ana');
  expect(await db().select().from(authVerification)).toEqual([]);
});

test('a refusal keeps the proven address for another try; it is used once', async () => {
  const inviteCode = await invite();
  await seedAccount('taken');
  const jar = await proven();
  expect(await registerPasswordless({ headers: jar.headers(), name: 'taken', age: 30, inviteCode })).toEqual({
    ok: false,
    reason: 'name.taken',
  });
  expect(await registerPasswordless({ headers: jar.headers(), name: 'ana', age: 15, inviteCode })).toEqual({
    ok: false,
    reason: 'age.under_16',
  });
  expect(await registerPasswordless({ headers: jar.headers(), name: 'ana', age: 30, inviteCode })).toMatchObject({ ok: true });
  expect(await registerPasswordless({ headers: jar.headers(), name: 'ana2', age: 30, inviteCode })).toEqual({
    ok: false,
    reason: 'signup.expired',
  });
});

test('without a proven address there is nothing to finish', async () => {
  const inviteCode = await invite();
  expect(await registerPasswordless({ headers: new Headers(), name: 'ana', age: 30, inviteCode })).toEqual({
    ok: false,
    reason: 'signup.expired',
  });
});

test('a Google-proven address links that Google account; one another account took meanwhile is left out', async () => {
  const inviteCode = await invite();
  const google = { sub: 'google-sub-1', name: 'Ana', idToken: 'token' };
  const result = await registerPasswordless({
    headers: (await proven({ via: 'google', google })).headers(),
    name: 'ana',
    age: 30,
    inviteCode,
  });
  if (!result.ok) throw new Error(result.reason);
  expect(
    await db()
      .select({ providerId: authAccount.providerId, accountId: authAccount.accountId })
      .from(authAccount)
      .where(eq(authAccount.userId, result.userId)),
  ).toEqual([{ providerId: 'google', accountId: 'google-sub-1' }]);

  const again = await proven({ email: 'other@example.test', via: 'google', google });
  const other = await registerPasswordless({ headers: again.headers(), name: 'other', age: 30, inviteCode });
  if (!other.ok) throw new Error(other.reason);
  expect(await db().select().from(authAccount).where(eq(authAccount.userId, other.userId))).toEqual([]);
});
