import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { db } from '../db/read.ts';
import { authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedTwoFactor } from '../testing/seed-a.ts';
import { AdminsBusy, takeAdminsLock } from './last-admin.ts';
import { claimUnverified } from './pre-claim.ts';
import { apiTokens } from './tables.ts';

// The admin side of claiming an unverified address (pre-claim.ts): whoever registered it may have
// been made an admin, so the claim takes the role and every token with it, under the admins lock.

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
});

const claim = (userId: string) => writer().transaction((tx) => claimUnverified(tx, userId));
const login = async (userId: string) =>
  (
    await db()
      .select({ role: authUser.role, verified: authUser.emailVerified, twoFactor: authUser.twoFactorEnabled })
      .from(authUser)
      .where(eq(authUser.id, userId))
  )[0];

async function elevatedToken(who: { userId: string; actorId: string }) {
  await writer()
    .insert(apiTokens)
    .values({
      userId: who.userId,
      actorId: who.actorId,
      name: 'mod',
      tokenHash: `hash-${who.userId}`,
      tail: 'abcd',
      scopes: ['mod:write'],
      elevated: true,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
}

test('claiming an unverified admin takes the role, two-factor and its elevated tokens', async () => {
  const rosa = await seedAccount('rosa', { role: 'admin' });
  await seedTwoFactor(rosa.userId);
  const squatter = await seedAccount('squatter', { role: 'admin', emailVerified: false });
  await seedTwoFactor(squatter.userId);
  await elevatedToken(squatter);
  expect(await claim(squatter.userId)).toBe(true);
  expect(await login(squatter.userId)).toEqual({ role: 'user', verified: true, twoFactor: false });
  const [token] = await db().select({ revokedAt: apiTokens.revokedAt }).from(apiTokens).where(eq(apiTokens.userId, squatter.userId));
  expect(token?.revokedAt).not.toBeNull();
  expect(await login(rosa.userId)).toMatchObject({ role: 'admin', twoFactor: true });
});

test('the last usable admin is never claimed (a guarded no-op), and a verified account is left alone', async () => {
  const only = await seedAccount('only', { role: 'admin', emailVerified: false });
  await seedTwoFactor(only.userId);
  expect(await claim(only.userId)).toBe(false);
  expect(await login(only.userId)).toEqual({ role: 'admin', verified: false, twoFactor: true });

  const verified = await seedAccount('verified', { role: 'admin' });
  expect(await claim(verified.userId)).toBe(false);
  expect(await login(verified.userId)).toEqual({ role: 'admin', verified: true, twoFactor: false });
});

test('a verified admin signing in takes no admins lock; an unverified one behind a busy lock is refused as busy', async () => {
  const rosa = await seedAccount('rosa', { role: 'admin' });
  await seedTwoFactor(rosa.userId);
  const squatter = await seedAccount('squatter', { role: 'admin', emailVerified: false });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let taken = () => {};
  const locked = new Promise<void>((resolve) => (taken = resolve));
  const holder = writer().transaction(async (t) => {
    await takeAdminsLock(t);
    taken();
    await held;
  });
  await locked;
  try {
    const started = Date.now();
    expect(await claim(rosa.userId)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
    await expect(claim(squatter.userId)).rejects.toBeInstanceOf(AdminsBusy);
    expect(await login(squatter.userId)).toMatchObject({ role: 'admin', verified: false });
  } finally {
    release();
    await holder;
  }
  // The busy claim waits out the whole lockWait (5s), vitest's default timeout.
}, 30_000);
