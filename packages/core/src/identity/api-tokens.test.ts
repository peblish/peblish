import { createOTP } from '@better-auth/utils/otp';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { siteBans } from '../bans/tables.ts';
import { db } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authSession, authTwoFactor, authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedTwoFactor } from '../testing/seed-a.ts';
import { createToken, hasTokens, listTokens, newApiToken, principalFromToken, revokeToken, wellFormedApiToken } from './api-tokens.ts';
import { markSession } from './session-two-factor.ts';
import { apiTokens } from './tables.ts';
import { claimTotpStep } from './totp-replay.ts';

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
});

const day = 24 * 60 * 60 * 1000;
/** The secret seedTwoFactor gives an admin here, and its authenticator code for a 30-second step. */
const seedSecret = 'peblish-seed-totp-secret-0123456';
const stepNow = () => Math.floor(Date.now() / 30_000);
const codeAt = (step: number) => createOTP(seedSecret).hotp(step);
/** Six digits that are no code of the steps the check accepts now. */
async function wrongCode(): Promise<string> {
  const good = await Promise.all([-1, 0, 1].map((offset) => codeAt(stepNow() + offset)));
  return ['000000', '111111', '222222', '333333'].find((code) => !good.includes(code)) ?? '444444';
}

/** An account with a live session; `admin` also turns two-factor on, `passed` marks the session. */
async function owner(name: string, options: { admin?: boolean; passed?: boolean; emailVerified?: boolean } = {}) {
  const account = await seedAccount(name, { role: options.admin ? 'admin' : 'user', emailVerified: options.emailVerified ?? true });
  if (options.admin) {
    await seedTwoFactor(account.userId, seedSecret);
    // A token counts as made under this two-factor from the millisecond after its row's (madeUnderTwoFactor).
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  const [session] = await writer()
    .insert(authSession)
    .values({ token: `session-${name}`, userId: account.userId, expiresAt: new Date(Date.now() + day) })
    .returning({ id: authSession.id });
  if (!session) throw new Error('no session');
  if (options.passed) await markSession(session.id);
  return { ...account, sessionId: session.id };
}

const make = (
  who: { userId: string; sessionId: string },
  scopes: string[] = ['read'],
  extra: { name?: string; days?: number; code?: string } = {},
) =>
  createToken({ userId: who.userId, sessionId: who.sessionId, name: extra.name ?? 'script', scopes, days: extra.days, code: extra.code });

const tokenCount = async (userId: string) => (await db().select().from(apiTokens).where(eq(apiTokens.userId, userId))).length;

async function issued(who: { userId: string; sessionId: string }, scopes: string[] = ['read'], code?: string) {
  const created = await make(who, scopes, { code });
  if (!created.ok) throw new Error(created.reason);
  return created;
}

test('a token has its shape and checksum, and one changed character fails the checksum', () => {
  const token = newApiToken();
  expect(token).toMatch(/^pblp_[0-9A-Za-z]{43}_[0-9A-Za-z]{6}$/);
  expect(wellFormedApiToken(token)).toBe(true);
  const flipped = `${token.slice(0, 10)}${token[10] === 'a' ? 'b' : 'a'}${token.slice(11)}`;
  expect(wellFormedApiToken(flipped)).toBe(false);
});

test('a token is stored only as its hash and tail, and acts as its owner', async () => {
  const mira = await owner('mira');
  const created = await issued(mira, ['read', 'mod:read']);
  const [row] = await db().select().from(apiTokens).where(eq(apiTokens.id, created.id));
  expect(row?.tokenHash).not.toContain(created.token);
  expect(row?.tail).toBe(created.token.slice(-4));
  expect(row?.elevated).toBe(false);
  expect(row ? row.expiresAt.getTime() - row.createdAt.getTime() : 0).toBe(90 * day);

  const found = await principalFromToken(created.token);
  expect(found).toMatchObject({
    ok: true,
    principal: { kind: 'local', actorId: mira.actorId, siteRole: 'user' },
    name: 'mira',
    token: { name: 'script', scopes: ['read', 'mod:read'] },
  });
  expect(await listTokens(mira.userId)).toMatchObject([{ id: created.id, tail: created.token.slice(-4) }]);
});

test('creation refuses a bad name, bad scopes, a bad expiry and a 21st live token', async () => {
  const mira = await owner('mira');
  expect(await make(mira, ['read'], { name: '  ' })).toEqual({ ok: false, reason: 'token.name_invalid' });
  expect(await make(mira, ['read'], { name: 'x'.repeat(81) })).toEqual({ ok: false, reason: 'token.name_invalid' });
  expect(await make(mira, ['read'], { name: 'ci\u0000bot' })).toEqual({ ok: false, reason: 'token.name_invalid' });
  // media:write: a real scope, not offered until an operation requires it.
  for (const scopes of [[], ['made:up'], ['read', 'read'], ['read', 'media:write']])
    expect(await make(mira, scopes)).toEqual({ ok: false, reason: 'token.scopes_invalid' });
  expect(await make(mira, ['read'], { days: 0 })).toEqual({ ok: false, reason: 'token.expiry_invalid' });
  expect(await make(mira, ['read'], { days: 366 })).toEqual({ ok: false, reason: 'token.expiry_invalid' });
  expect(await make(mira, ['mod:write'], { days: 91 })).toEqual({ ok: false, reason: 'token.expiry_invalid' });
  expect((await make(mira, ['read'], { days: 365 })).ok).toBe(true);

  for (let i = 1; i < 20; i += 1) await issued(mira);
  expect(await make(mira)).toEqual({ ok: false, reason: 'token.limit' });
  // A revoked token no longer counts.
  const [first] = await listTokens(mira.userId);
  expect(await revokeToken(mira.userId, first!.id)).toBe(true);
  expect((await make(mira)).ok).toBe(true);
});

test('creation needs a verified email, no site ban, an owner not deleted and a live session of theirs', async () => {
  const unverified = await owner('nova', { emailVerified: false });
  expect(await make(unverified)).toEqual({ ok: false, reason: 'auth.email_unverified' });
  const banned = await owner('ruth');
  await writer().insert(siteBans).values({ actorId: banned.actorId, source: 'local' });
  expect(await make(banned)).toEqual({ ok: false, reason: 'auth.site_banned' });
  const mira = await owner('mira');
  expect(await make({ userId: mira.userId, sessionId: banned.sessionId })).toEqual({ ok: false, reason: 'auth.required' });
  await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, mira.actorId));
  expect(await make(mira)).toEqual({ ok: false, reason: 'auth.actor_deleted' });
});

test('admin scopes need an admin with two-factor in a session that passed it; the caller cannot claim elevation', async () => {
  const member = await owner('mira', { passed: true });
  expect(await make(member, ['admin:read'])).toEqual({ ok: false, reason: 'token.scope_ineligible' });
  const unmarked = await owner('ada', { admin: true });
  expect(await make(unmarked, ['admin:read'])).toEqual({ ok: false, reason: 'token.scope_ineligible' });
  // An admin token made in that session is a plain user's.
  const plain = await issued(unmarked);
  expect(await principalFromToken(plain.token)).toMatchObject({ ok: true, principal: { siteRole: 'user' } });

  const admin = await owner('root', { admin: true, passed: true });
  const created = await issued(admin, ['admin:read'], await codeAt(stepNow()));
  expect(created.elevated).toBe(true);
  expect(await principalFromToken(created.token)).toMatchObject({ ok: true, principal: { siteRole: 'admin' } });
});

test('an admin scope also needs a current authenticator code, good once; a token without one needs none', async () => {
  const admin = await owner('root', { admin: true, passed: true });
  expect(await make(admin, ['read', 'admin:read'])).toEqual({ ok: false, reason: 'token.code_invalid' });
  expect(await make(admin, ['admin:read'], { code: await wrongCode() })).toEqual({ ok: false, reason: 'token.code_invalid' });
  // A recovery code is not an authenticator code.
  expect(await make(admin, ['admin:read'], { code: 'seed0-backup' })).toEqual({ ok: false, reason: 'token.code_invalid' });

  const code = await codeAt(stepNow());
  const created = await make(admin, ['read', 'admin:read'], { code: `${code.slice(0, 3)} ${code.slice(3)}` });
  expect(created).toMatchObject({ ok: true, elevated: true });
  expect(await make(admin, ['admin:read'], { code })).toEqual({ ok: false, reason: 'token.code_invalid' });

  // A session alone still makes a token without admin scopes, elevated under the rules already there.
  expect(await make(admin, ['read', 'mod:read'])).toMatchObject({ ok: true, elevated: true });
  expect(await tokenCount(admin.userId)).toBe(2);
});

test('a code spent at sign-in is not good for a token; codes here never change the sign-in lockout, and a lock it holds refuses', async () => {
  const admin = await owner('root', { admin: true, passed: true });
  const step = stepNow();
  expect(await claimTotpStep(admin.userId, step)).toBe(true);
  expect(await make(admin, ['admin:read'], { code: await codeAt(step) })).toEqual({ ok: false, reason: 'token.code_invalid' });
  const lockout = async () => {
    const [row] = await db()
      .select({ failed: authTwoFactor.failedVerificationCount, lockedUntil: authTwoFactor.lockedUntil })
      .from(authTwoFactor)
      .where(eq(authTwoFactor.userId, admin.userId));
    return row;
  };
  const before = await lockout();

  const wrong = await wrongCode();
  for (let i = 0; i < 12; i += 1)
    expect(await make(admin, ['admin:read'], { code: wrong })).toEqual({ ok: false, reason: 'token.code_invalid' });
  expect(await lockout()).toEqual(before);

  // A lock the sign-in challenge set refuses even a good code while it lasts.
  const setLockout = (failed: number, lockedUntil: Date) =>
    writer().update(authTwoFactor).set({ failedVerificationCount: failed, lockedUntil }).where(eq(authTwoFactor.userId, admin.userId));
  await setLockout(10, new Date(Date.now() + 60_000));
  expect(await make(admin, ['admin:read'], { code: await codeAt(step + 1) })).toEqual({ ok: false, reason: 'token.code_locked' });
  expect(await tokenCount(admin.userId)).toBe(0);

  // Once it has run out a good code makes the token, and the sign-in's count and lock stay as it left them.
  const ended = new Date(Date.now() - 1);
  await setLockout(3, ended);
  expect(await make(admin, ['admin:read'], { code: await codeAt(step + 1) })).toMatchObject({ ok: true, elevated: true });
  expect(await lockout()).toEqual({ failed: 3, lockedUntil: ended });
});

test('admin power ends when two-factor is turned off or the role is removed', async () => {
  const admin = await owner('root', { admin: true, passed: true });
  const created = await issued(admin, ['admin:read'], await codeAt(stepNow()));
  await writer().update(authUser).set({ twoFactorEnabled: false }).where(eq(authUser.id, admin.userId));
  expect(await principalFromToken(created.token)).toMatchObject({ ok: true, principal: { siteRole: 'user' } });
  await writer().update(authUser).set({ twoFactorEnabled: true, role: 'user' }).where(eq(authUser.id, admin.userId));
  expect(await principalFromToken(created.token)).toMatchObject({ ok: true, principal: { siteRole: 'user' } });
});

test('a revoked, expired, unknown or malformed token, a deleted owner and a site-banned owner are refused', async () => {
  const mira = await owner('mira');
  const revoked = await issued(mira);
  await revokeToken(mira.userId, revoked.id);
  expect(await principalFromToken(revoked.token)).toEqual({ ok: false, reason: 'auth.token_invalid' });
  expect(await principalFromToken(newApiToken())).toEqual({ ok: false, reason: 'auth.token_invalid' });
  expect(await principalFromToken('pblp_nonsense')).toEqual({ ok: false, reason: 'auth.token_invalid' });

  const live = await issued(mira);
  expect(await principalFromToken(live.token, new Date(Date.now() + 91 * day))).toEqual({ ok: false, reason: 'auth.token_expired' });

  await writer().insert(siteBans).values({ actorId: mira.actorId, source: 'local' });
  expect(await principalFromToken(live.token)).toEqual({ ok: false, reason: 'auth.site_banned' });
  await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, mira.actorId));
  expect(await principalFromToken(live.token)).toEqual({ ok: false, reason: 'auth.actor_deleted' });
});

test('last_used_at is written on first use and then at most once per 10 minutes', async () => {
  const mira = await owner('mira');
  const created = await issued(mira);
  const lastUsed = async () => (await db().select({ at: apiTokens.lastUsedAt }).from(apiTokens).where(eq(apiTokens.id, created.id)))[0]?.at;
  const start = new Date();
  await principalFromToken(created.token, start);
  expect(await lastUsed()).toEqual(start);
  await principalFromToken(created.token, new Date(start.getTime() + 9 * 60_000));
  expect(await lastUsed()).toEqual(start);
  const later = new Date(start.getTime() + 10 * 60_000);
  await principalFromToken(created.token, later);
  expect(await lastUsed()).toEqual(later);
});

test("revoking is the owner's only", async () => {
  const [mira, nova] = [await owner('mira'), await owner('nova')];
  const created = await issued(mira);
  expect(await revokeToken(nova.userId, created.id)).toBe(false);
  expect(await revokeToken(mira.userId, created.id)).toBe(true);
  expect(await revokeToken(mira.userId, created.id)).toBe(false);
  expect(await listTokens(mira.userId)).toMatchObject([{ id: created.id, revokedAt: expect.any(Date) }]);
});

test('the list shows live tokens first, then those revoked or expired in the last 30 days; a create deletes older ones', async () => {
  const mira = await owner('mira');
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await issued(mira, ['read'])).id);
  const [oldRevoked, oldExpired, revoked, expired, live] = ids as [string, string, string, string, string];
  const ago = (days: number) => new Date(Date.now() - days * day);
  const set = (id: string, values: Partial<typeof apiTokens.$inferInsert>) =>
    writer().update(apiTokens).set(values).where(eq(apiTokens.id, id));
  await set(oldRevoked, { revokedAt: ago(31) });
  await set(oldExpired, { createdAt: ago(60), expiresAt: ago(31) });
  await set(revoked, { revokedAt: ago(1) });
  await set(expired, { createdAt: ago(60), expiresAt: ago(1) });

  expect((await listTokens(mira.userId)).map((token) => token.id)).toEqual([live, revoked, expired]);
  expect(await db().select().from(apiTokens).where(eq(apiTokens.userId, mira.userId))).toHaveLength(5);
  const newest = await issued(mira);
  expect(
    (await db().select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.userId, mira.userId))).map((row) => row.id).sort(),
  ).toEqual([newest.id, live, revoked, expired].sort());

  // Only tokens dead for longer than 30 days leave the list, and the tokens tab with them.
  const nova = await owner('nova');
  expect(await hasTokens(nova.userId)).toBe(false);
  await set((await issued(nova)).id, { revokedAt: ago(31) });
  expect(await hasTokens(nova.userId)).toBe(false);
  expect(await hasTokens(mira.userId)).toBe(true);
});
