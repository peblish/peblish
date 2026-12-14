import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { siteBans } from '../bans/tables.ts';
import { db } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authSession, authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { cookieJar } from '../testing/cookie-jar.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedTwoFactor, totpCode } from '../testing/seed-a.ts';
import { auth } from './auth.ts';
import { sessionPassedTwoFactor } from './second-factor.ts';
import { currentSession } from './session.ts';
import { completeSignIn, signInWithPassword } from './sign-in.ts';

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
});
afterEach(() => vi.restoreAllMocks());

const browser = { 'user-agent': 'Mozilla/5.0 Firefox/132.0', 'x-forwarded-for': '203.0.113.7' };

test('a member without two-factor gets a session at once', async () => {
  const mira = await seedAccount('mira');
  const signedIn = await completeSignIn(mira.userId, new Headers(browser));
  if (!signedIn.ok) throw new Error(signedIn.reason);
  expect(signedIn.twoFactor).toBe(false);
  const session = await currentSession(cookieJar(signedIn.cookies).headers());
  expect(session?.view.userId).toBe(mira.userId);
  const [row] = await db().select().from(authSession).where(eq(authSession.userId, mira.userId));
  expect(row).toMatchObject({ ipAddress: '203.0.113.7', userAgent: browser['user-agent'] });
  expect(await sessionPassedTwoFactor(session!.sessionId)).toBe(false);
});

test("two-factor: the hand-off is better-auth's own challenge, so verifyTOTP finishes it and marks the session", async () => {
  const other = await seedAccount('other');
  const mira = await seedAccount('mira', { role: 'admin' });
  const { secret } = await seedTwoFactor(mira.userId);
  // The browser is still signed in as someone else: the hand-off must clear that session cookie,
  // or verifyTOTP would take the request as that session confirming a setup.
  const before = await completeSignIn(other.userId, new Headers(browser));
  if (!before.ok) throw new Error(before.reason);
  const jar = cookieJar(before.cookies);

  const handOff = await completeSignIn(mira.userId, jar.headers(browser));
  if (!handOff.ok) throw new Error(handOff.reason);
  expect(handOff.twoFactor).toBe(true);
  jar.apply(handOff.cookies);
  expect(jar.has('session_token')).toBe(false);
  expect(jar.has('two_factor')).toBe(true);
  expect(await db().select().from(authSession).where(eq(authSession.userId, mira.userId))).toEqual([]);

  const { headers } = await (
    await auth()
  ).api.verifyTOTP({ body: { code: totpCode(secret) }, headers: jar.headers(browser), returnHeaders: true });
  jar.apply(headers.getSetCookie());
  const session = await currentSession(jar.headers());
  expect(session?.view.userId).toBe(mira.userId);
  expect(await sessionPassedTwoFactor(session!.sessionId)).toBe(true);
  expect(session?.view.siteRole).toBe('admin');
});

test('refuses what a password sign-in cannot reach: no account, no actor, a deleted actor; a site ban signs in', async () => {
  const gone = await seedAccount('gone');
  await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, gone.actorId));
  expect(await completeSignIn(gone.userId, new Headers())).toEqual({ ok: false, reason: 'target.deleted' });

  const orphan = await seedAccount('orphan');
  await writer().update(actors).set({ userId: null }).where(eq(actors.id, orphan.actorId));
  expect(await completeSignIn(orphan.userId, new Headers())).toEqual({ ok: false, reason: 'target.not_found' });

  await writer().delete(authUser).where(eq(authUser.id, orphan.userId));
  expect(await completeSignIn(orphan.userId, new Headers())).toEqual({ ok: false, reason: 'target.not_found' });

  const banned = await seedAccount('banned');
  await writer().insert(siteBans).values({ actorId: banned.actorId, source: 'local' });
  expect(await completeSignIn(banned.userId, new Headers())).toMatchObject({ ok: true, twoFactor: false });
  expect(await db().select().from(authSession).where(eq(authSession.userId, gone.userId))).toEqual([]);
});

const wrong = { ok: false, reason: 'credentials.invalid' };
const limited = { ok: false, reason: 'rate.limited' };
const byPassword = (identifier: string, password: string, ip = '203.0.113.7') =>
  signInWithPassword({ identifier, password, ip, headers: new Headers(browser) });

/** Spies on better-auth's own hasher: how many scrypt runs (hash or verify) the calls in between cost. */
async function scryptRuns() {
  const { password } = await (await auth()).$context;
  const hash = vi.spyOn(password, 'hash');
  const verify = vi.spyOn(password, 'verify');
  return () => {
    const runs = hash.mock.calls.length + verify.mock.calls.length;
    hash.mockClear();
    verify.mockClear();
    return runs;
  };
}

test('password: wrong passwords through a handle never tell which address is its account', async () => {
  const mira = await seedAccount('mira');
  await seedAccount('lena');
  for (let i = 0; i < 5; i++) expect(await byPassword('@mira', 'not the password')).toEqual(wrong);
  // Mira's own address, another member's, no one's and one better-auth rejects answer alike, each at one scrypt run.
  const runs = await scryptRuns();
  for (const guess of [mira.email, 'lena@example.test', 'nobody@example.test', 'a..b@example.test']) {
    expect(await byPassword(guess, 'not the password')).toEqual(wrong);
    expect(runs()).toBe(1);
  }
});

test("password: past the account's silent budget the right password reads as wrong, at a wrong password's cost", async () => {
  const mira = await seedAccount('mira');
  for (let i = 0; i < 5; i++) expect(await byPassword('@mira', 'not the password', `203.0.113.${10 + i}`)).toEqual(wrong);
  const runs = await scryptRuns();
  // better-auth still looks the account up, as for any wrong password.
  const lookedUp = vi.spyOn((await auth()).api, 'signInEmail');
  expect(await byPassword(mira.email, mira.password, '203.0.113.20')).toEqual(wrong);
  expect(runs()).toBe(1);
  expect(lookedUp).toHaveBeenCalledTimes(1);
  expect(await db().select().from(authSession)).toEqual([]);
});

test('password: a success refunds the typed and the account budgets', async () => {
  const mira = await seedAccount('mira');
  for (let i = 0; i < 4; i++) expect(await byPassword('@mira', 'not the password')).toEqual(wrong);
  // Two more in the window, each past both budgets were it not refunded.
  for (let i = 0; i < 2; i++) expect(await byPassword('@mira', mira.password)).toMatchObject({ ok: true, twoFactor: false });
});

test('password: rate.limited counts what was typed from one client address, and the client address', async () => {
  for (let i = 0; i < 5; i++) expect(await byPassword('nobody@example.test', 'not the password')).toEqual(wrong);
  expect(await byPassword('Nobody@example.test ', 'not the password')).toEqual(limited);
  // The same name from another client address is not refused.
  expect(await byPassword('nobody@example.test', 'not the password', '203.0.113.8')).toEqual(wrong);
  // A client address gets ten tries, whatever was typed.
  for (let i = 0; i < 10; i++) expect(await byPassword(`@ghost${i}`, 'not the password', '203.0.113.9')).toEqual(wrong);
  expect(await byPassword('@ghost10', 'not the password', '203.0.113.9')).toEqual(limited);
});
