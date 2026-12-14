import { symmetricDecrypt } from 'better-auth/crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../db/read.ts';
import { authSession, authTwoFactor, authUser, authVerification } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedPasswordless, seedTwoFactor, totpCode } from '../testing/seed-a.ts';
import { cookieJar } from '../testing/cookie-jar.ts';
import { completeSignIn } from './sign-in.ts';
import { sql } from 'drizzle-orm';
import { PASSWORD_MAX } from '@peblish/schema/identity';
import { auth, authErrorCode } from './auth.ts';
import { createToken, principalFromToken } from './api-tokens.ts';
import { currentSession } from './session.ts';
import { markSession } from './session-two-factor.ts';
import { revokeAdminAs } from '../admins/service.ts';
import { apiTokens } from './tables.ts';
import { changePasswordAs, confirmTotpSetup, resetPasswordWithToken, startTotpSetup, turnOffTwoFactor } from './two-factor.ts';

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
});

/** Signs in with the password: a two-factor account gets the challenge cookie, sent back as `cookie`. */
async function challenge(email: string, password: string): Promise<Headers> {
  const { headers } = await (await auth()).api.signInEmail({ body: { email, password }, returnHeaders: true });
  return new Headers({
    cookie: headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; '),
  });
}

const refusal = (attempt: Promise<unknown>) => attempt.then(() => 'accepted', authErrorCode);

test('one TOTP code opens one session: a second challenge with it is refused, the next step still works', async () => {
  const mira = await seedAccount('mira');
  const { secret } = await seedTwoFactor(mira.userId);
  const api = (await auth()).api;
  const now = Date.now();
  const code = totpCode(secret, now);

  await api.verifyTOTP({ body: { code }, headers: await challenge(mira.email, mira.password) });
  const second = await challenge(mira.email, mira.password);
  expect(await refusal(api.verifyTOTP({ body: { code }, headers: second }))).toBe('INVALID_CODE');
  await api.verifyTOTP({ body: { code: totpCode(secret, now + 30_000) }, headers: second });
  expect(await db().select().from(authSession).where(eq(authSession.userId, mira.userId))).toHaveLength(2);
});

test('two challenges racing with one code: one session', async () => {
  const mira = await seedAccount('mira');
  const { secret } = await seedTwoFactor(mira.userId);
  const api = (await auth()).api;
  const code = totpCode(secret);
  const [a, b] = [await challenge(mira.email, mira.password), await challenge(mira.email, mira.password)];
  const outcomes = await Promise.all([
    refusal(api.verifyTOTP({ body: { code }, headers: a })),
    refusal(api.verifyTOTP({ body: { code }, headers: b })),
  ]);
  expect(outcomes.sort()).toEqual(['INVALID_CODE', 'accepted']);
  expect(await db().select().from(authSession).where(eq(authSession.userId, mira.userId))).toHaveLength(1);
});

test('a recovery code works once', async () => {
  const mira = await seedAccount('mira');
  const { backupCodes } = await seedTwoFactor(mira.userId);
  const api = (await auth()).api;
  const code = backupCodes[0] ?? '';
  await api.verifyBackupCode({ body: { code }, headers: await challenge(mira.email, mira.password) });
  const again = api.verifyBackupCode({ body: { code }, headers: await challenge(mira.email, mira.password) });
  expect(await refusal(again)).toBe('INVALID_BACKUP_CODE');
});

/** The account's two-factor row as stored: secret and recovery codes, each opened with the auth secret. */
async function storedTwoFactor(userId: string) {
  const [row] = await db().select().from(authTwoFactor).where(eq(authTwoFactor.userId, userId));
  const key = (await (await auth()).$context).secretConfig;
  const open = (sealed: string) => symmetricDecrypt({ key, data: sealed });
  return { raw: row!.backupCodes, secret: await open(row!.secret), codes: JSON.parse(await open(row!.backupCodes)) as string[] };
}

test('recovery codes are stored sealed with the auth secret, at setup and after one is used', async () => {
  const mira = await seedAccount('mira');
  const cookies = await challenge(mira.email, mira.password);
  const sessionId = (await currentSession(cookies))!.sessionId;
  await startTotpSetup(sessionId, mira.userId, cookies, mira.password);

  // Sealed as better-auth seals the TOTP secret: hex of XChaCha20-Poly1305 output, never JSON.
  const setup = await storedTwoFactor(mira.userId);
  expect(setup.raw).toMatch(/^[0-9a-f]+$/);
  expect(setup.codes).toHaveLength(10);
  await confirmTotpSetup(mira.userId, sessionId, cookies, totpCode(setup.secret));

  const [used, ...rest] = setup.codes;
  await (await auth()).api.verifyBackupCode({ body: { code: used! }, headers: await challenge(mira.email, mira.password) });
  const after = await storedTwoFactor(mira.userId);
  expect(after.raw).toMatch(/^[0-9a-f]+$/);
  expect(after.codes).toEqual(rest);
});

/** An admin with two-factor on, signed in through the code: the cookies and the session, which passed two-factor. */
async function signedInWithCode(name: string, role: 'admin' | 'user' = 'admin') {
  const person = await seedAccount(name, { role });
  const { secret } = await seedTwoFactor(person.userId);
  const { headers } = await (
    await auth()
  ).api.verifyTOTP({
    body: { code: totpCode(secret) },
    headers: await challenge(person.email, person.password),
    returnHeaders: true,
  });
  const cookies = new Headers({
    cookie: headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; '),
  });
  const sessionId = (await currentSession(cookies))!.sessionId;
  return { ...person, secret, cookies, sessionId };
}

/** The next step's code, which an admin-scoped token needs: this step's was spent signing in (signedInWithCode). */
const nextCode = (secret: string) => totpCode(secret, Date.now() + 30_000);

const liveTokens = async (userId: string) =>
  (
    await db()
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
  ).map(({ id }) => id);

test('turning two-factor off revokes the tokens made in a session that passed it, and only those', async () => {
  const mira = await signedInWithCode('mira');
  const theo = await signedInWithCode('theo');
  const make = async (who: { userId: string; secret: string }, sessionId: string, scopes: string[]) => {
    const made = await createToken({ userId: who.userId, sessionId, name: 'script', scopes, code: nextCode(who.secret) });
    if (!made.ok) throw new Error(made.reason);
    return made;
  };
  const elevated = await make(mira, mira.sessionId, ['read', 'admin:read']);
  // A session signed in with the password alone (two-factor was turned on after it began).
  const [plainSession] = await writer()
    .insert(authSession)
    .values({ token: 'session-mira-plain', userId: mira.userId, expiresAt: new Date(Date.now() + 86_400_000) })
    .returning({ id: authSession.id });
  const plain = await make(mira, plainSession!.id, ['read']);
  const others = await make(theo, theo.sessionId, ['read', 'admin:read']);
  expect([elevated.elevated, plain.elevated, others.elevated]).toEqual([true, false, true]);

  // A wrong password changes nothing.
  expect(await refusal(turnOffTwoFactor(mira.userId, mira.cookies, 'not the password'))).toBe('INVALID_PASSWORD');
  expect((await liveTokens(mira.userId)).sort()).toEqual([elevated.id, plain.id].sort());

  const cookies = await turnOffTwoFactor(mira.userId, mira.cookies, mira.password);
  expect(await liveTokens(mira.userId)).toEqual([plain.id]);
  expect(await liveTokens(theo.userId)).toEqual([others.id]);

  // A session marked as having passed two-factor still makes no elevated token while it is off.
  const now = new Headers({ cookie: cookies.map((value) => value.split(';')[0]).join('; ') });
  const after = (await currentSession(now))!.sessionId;
  await markSession(after);
  expect(await make(mira, after, ['read'])).toMatchObject({ elevated: false });

  // Two-factor on again: the revoked token stays refused.
  await writer().update(authUser).set({ twoFactorEnabled: true }).where(eq(authUser.id, mira.userId));
  expect(await principalFromToken(elevated.token)).toEqual({ ok: false, reason: 'auth.token_invalid' });
  expect(await principalFromToken(plain.token)).toMatchObject({ ok: true, principal: { siteRole: 'user' } });
});

test('confirming a two-factor setup revokes an elevated token left over from before', async () => {
  const mira = await seedAccount('mira');
  const cookies = await challenge(mira.email, mira.password);
  const sessionId = (await currentSession(cookies))!.sessionId;
  const made = await createToken({ userId: mira.userId, sessionId, name: 'script', scopes: ['read'] });
  if (!made.ok) throw new Error(made.reason);
  // As if turning two-factor off had stopped before its revoke.
  await writer().update(apiTokens).set({ elevated: true }).where(eq(apiTokens.id, made.id));
  await startTotpSetup(sessionId, mira.userId, cookies, mira.password);
  await confirmTotpSetup(mira.userId, sessionId, cookies, totpCode((await storedTwoFactor(mira.userId)).secret));
  expect(await liveTokens(mira.userId)).toEqual([]);
});

/** The cookies a sign-in or a verify answered with, as a request's Cookie header. */
const cookiesOf = (headers: Headers) =>
  new Headers({
    cookie: headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; '),
  });

test("an elevated token from an earlier two-factor is a plain user's once two-factor is on again, whatever path turned it on", async () => {
  const mira = await signedInWithCode('mira');
  // Elevated by the session alone, without an admin scope: confirming the new setup below takes the next step's code.
  const old = await createToken({ userId: mira.userId, sessionId: mira.sessionId, name: 'script', scopes: ['read'] });
  if (!old.ok) throw new Error(old.reason);
  expect(await principalFromToken(old.token)).toMatchObject({ ok: true, principal: { siteRole: 'admin' } });

  // Off and on again through better-auth alone, with neither of our revokes: as if both had stopped short.
  const api = (await auth()).api;
  const off = await api.disableTwoFactor({ body: { password: mira.password }, headers: mira.cookies, returnHeaders: true });
  const cookies = cookiesOf(off.headers);
  const sessionId = (await currentSession(cookies))!.sessionId;
  await startTotpSetup(sessionId, mira.userId, cookies, mira.password);
  // The next step's code: this step's was used to sign in.
  const code = totpCode((await storedTwoFactor(mira.userId)).secret, Date.now() + 30_000);
  const on = await api.verifyTOTP({ body: { code }, headers: cookies, returnHeaders: true });
  expect(await liveTokens(mira.userId)).toEqual([old.id]);
  expect(await principalFromToken(old.token)).toMatchObject({ ok: true, principal: { siteRole: 'user' } });

  // A token made under the new two-factor, in the session that confirmed it, is an admin's.
  const confirmed = (await currentSession(cookiesOf(on.headers)))!.sessionId;
  // Made a minute later, with that moment's code: the next step's confirmed the setup.
  const later = Date.now() + 60_000;
  const made = await createToken(
    {
      userId: mira.userId,
      sessionId: confirmed,
      name: 'script',
      scopes: ['read', 'admin:read'],
      code: totpCode((await storedTwoFactor(mira.userId)).secret, later),
    },
    new Date(later),
  );
  if (!made.ok) throw new Error(made.reason);
  expect(await principalFromToken(made.token)).toMatchObject({ ok: true, principal: { siteRole: 'admin' } });
});

test('changing the password revokes every token of the account; a wrong or unacceptable password revokes none', async () => {
  const mira = await signedInWithCode('mira');
  const theo = await signedInWithCode('theo');
  const make = async (who: { userId: string; sessionId: string; secret: string }, scopes: string[]) => {
    const made = await createToken({ userId: who.userId, sessionId: who.sessionId, name: 'script', scopes, code: nextCode(who.secret) });
    if (!made.ok) throw new Error(made.reason);
    return made.id;
  };
  const mine = [await make(mira, ['read']), await make(mira, ['read', 'admin:read'])].sort();
  const others = await make(theo, ['read']);

  const change = (current: string, next: string) => changePasswordAs(mira.sessionId, mira.cookies, { current, next });
  expect(await refusal(change('not the password', 'a new twelve char password'))).toBe('INVALID_PASSWORD');
  expect(await refusal(change(mira.password, 'too short'))).toBe('PASSWORD_TOO_SHORT');
  expect((await liveTokens(mira.userId)).sort()).toEqual(mine);

  await change(mira.password, 'a new twelve char password');
  expect(await liveTokens(mira.userId)).toEqual([]);
  expect(await liveTokens(theo.userId)).toEqual([others]);
});

test('a password reset revokes every token of the account; an unknown token or unacceptable password revokes none', async () => {
  const mira = await signedInWithCode('mira');
  const made = await createToken({
    userId: mira.userId,
    sessionId: mira.sessionId,
    name: 'script',
    scopes: ['read', 'admin:read'],
    code: nextCode(mira.secret),
  });
  if (!made.ok) throw new Error(made.reason);
  // The row better-auth's requestPasswordReset writes for the mailed link.
  await writer()
    .insert(authVerification)
    .values({ identifier: 'reset-password:mailed-token', value: mira.userId, expiresAt: new Date(Date.now() + 60_000) });

  expect(await refusal(resetPasswordWithToken('another-token', 'a brand new passphrase'))).toBe('INVALID_TOKEN');
  expect(await refusal(resetPasswordWithToken('mailed-token', 'too short'))).toBe('PASSWORD_TOO_SHORT');
  expect(await liveTokens(mira.userId)).toEqual([made.id]);

  await resetPasswordWithToken('mailed-token', 'a brand new passphrase');
  expect(await liveTokens(mira.userId)).toEqual([]);
  expect(await principalFromToken(made.token)).toEqual({ ok: false, reason: 'auth.token_invalid' });
});

test('a token made while the password changes or resets, before the old sessions end, is revoked with the rest', async () => {
  const mira = await signedInWithCode('mira');
  const theo = await signedInWithCode('theo');
  const api = (await auth()).api;
  const made: string[] = [];
  let who = mira;
  const makeToken = async () => {
    const created = await createToken({ userId: who.userId, sessionId: who.sessionId, name: 'script', scopes: ['read'] });
    if (!created.ok) throw new Error(created.reason);
    made.push(created.token);
  };
  // A token made by the still-live session after the first revoke, just before better-auth's write.
  const change = api.changePassword;
  const changing = vi.spyOn(api, 'changePassword').mockImplementation(async (...args) => {
    await makeToken();
    return change(...args);
  });
  const reset = api.resetPassword;
  const resetting = vi.spyOn(api, 'resetPassword').mockImplementation(async (...args) => {
    await makeToken();
    return reset(...args);
  });
  try {
    await changePasswordAs(mira.sessionId, mira.cookies, { current: mira.password, next: 'a new twelve char password' });
    expect(await liveTokens(mira.userId)).toEqual([]);
    who = theo;
    await writer()
      .insert(authVerification)
      .values({ identifier: 'reset-password:mailed-token', value: theo.userId, expiresAt: new Date(Date.now() + 60_000) });
    await resetPasswordWithToken('mailed-token', 'a brand new passphrase');
    expect(await liveTokens(theo.userId)).toEqual([]);
    expect(made).toHaveLength(2);
    for (const token of made) expect(await principalFromToken(token)).toEqual({ ok: false, reason: 'auth.token_invalid' });
  } finally {
    changing.mockRestore();
    resetting.mockRestore();
  }
});

test('the last usable admin cannot turn two-factor off; with another usable admin they can', async () => {
  const mira = await signedInWithCode('mira');
  // An admin with two-factor off cannot use the admin pages, so does not count.
  await seedAccount('idle', { role: 'admin' });
  expect(await refusal(turnOffTwoFactor(mira.userId, mira.cookies, mira.password))).toBe('admin.last');
  // Refused before the password is looked at: a wrong one says the same.
  expect(await refusal(turnOffTwoFactor(mira.userId, mira.cookies, 'not the password'))).toBe('admin.last');
  expect((await db().select({ on: authUser.twoFactorEnabled }).from(authUser).where(eq(authUser.id, mira.userId)))[0]?.on).toBe(true);

  await signedInWithCode('theo');
  await turnOffTwoFactor(mira.userId, mira.cookies, mira.password);
  expect((await db().select({ on: authUser.twoFactorEnabled }).from(authUser).where(eq(authUser.id, mira.userId)))[0]?.on).toBe(false);
});

test('a step-down and two-factor going off at the same moment leave one usable admin', async () => {
  const mira = await signedInWithCode('mira');
  const theo = await signedInWithCode('theo');
  const [off, stepped] = await Promise.all([
    refusal(turnOffTwoFactor(mira.userId, mira.cookies, mira.password)),
    revokeAdminAs({ kind: 'local', actorId: theo.actorId, siteRole: 'admin' }, theo.actorId, { code: nextCode(theo.secret), reason: null }),
  ]);
  // Whichever went first, the other found itself the last usable admin.
  expect([off === 'accepted', stepped.ok].filter(Boolean)).toHaveLength(1);
  expect(off === 'admin.last' || (!stepped.ok && stepped.reason === 'admin.last')).toBe(true);
});

test('more turn-offs at once than the write pool holds all finish: wrong codes, and an admin’s own', async () => {
  // A member without a password, signed in, then two-factor on: wrong emailed codes, three times the pool.
  const ana = await seedPasswordless('ana');
  const signed = await completeSignIn(ana.userId, new Headers());
  if (!signed.ok) throw new Error(signed.reason);
  const anaCookies = cookieJar(signed.cookies).headers();
  await seedTwoFactor(ana.userId);
  const wrong = Array.from({ length: 30 }, () => refusal(turnOffTwoFactor(ana.userId, anaCookies, { code: '000000', ip: '203.0.113.7' })));
  // An admin beside another usable one, with the right password, a dozen times at once: each takes the admins lock in turn.
  const mira = await signedInWithCode('mira');
  await signedInWithCode('theo');
  const own = Array.from({ length: 12 }, () => refusal(turnOffTwoFactor(mira.userId, mira.cookies, mira.password)));
  let stuck: ReturnType<typeof setTimeout> | undefined;
  const settled = await Promise.race([
    Promise.all([...wrong, ...own]),
    new Promise<never>((_, reject) => (stuck = setTimeout(() => reject(new Error('turn-offs did not finish: the pool is stuck')), 30_000))),
  ]);
  clearTimeout(stuck);
  expect(settled.slice(0, 30).includes('accepted')).toBe(false);
  expect(settled.slice(30)).toContain('accepted');
  const on = async (userId: string) =>
    (await db().select({ on: authUser.twoFactorEnabled }).from(authUser).where(eq(authUser.id, userId)))[0]?.on;
  expect(await on(ana.userId)).toBe(true);
  expect(await on(mira.userId)).toBe(false);
});

/** Waits until some statement in this database waits on a lock: the call under test reached its row lock. */
async function untilSomeoneWaits() {
  for (let i = 0; i < 200; i++) {
    const [row] = await db().execute<{ n: number }>(
      sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if ((row?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('nothing waited on a lock');
}

test('a member made an admin while turning two-factor off is refused as busy, not left an admin without it', async () => {
  const rosa = await signedInWithCode('rosa');
  const mira = await signedInWithCode('mira', 'user');
  // Another transaction holds Mira's login row, as a grant deciding about her does, then makes her an admin.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let taken = () => {};
  const locked = new Promise<void>((resolve) => (taken = resolve));
  const grant = writer().transaction(async (t) => {
    await t.select({ id: authUser.id }).from(authUser).where(eq(authUser.id, mira.userId)).for('no key update');
    taken();
    await held;
    await t.update(authUser).set({ role: 'admin' }).where(eq(authUser.id, mira.userId));
  });
  await locked;
  // She read role user and took no admins lock; her write waits on the row, then finds an admin.
  const off = refusal(turnOffTwoFactor(mira.userId, mira.cookies, mira.password));
  await untilSomeoneWaits();
  release();
  await grant;
  expect(await off).toBe('admin.busy');
  expect((await db().select({ on: authUser.twoFactorEnabled }).from(authUser).where(eq(authUser.id, mira.userId)))[0]?.on).toBe(true);
  // Tried again, she takes the locked path: Rosa remains, so she may.
  await turnOffTwoFactor(mira.userId, mira.cookies, mira.password);
  expect((await db().select({ on: authUser.twoFactorEnabled }).from(authUser).where(eq(authUser.id, mira.userId)))[0]?.on).toBe(false);
  void rosa;
});

test('a password longer than any password can be is refused before it is hashed', async () => {
  const mira = await signedInWithCode('mira');
  await signedInWithCode('theo');
  const long = 'x'.repeat(PASSWORD_MAX + 1);
  expect(await refusal(turnOffTwoFactor(mira.userId, mira.cookies, long))).toBe('INVALID_PASSWORD');
  expect(await refusal(changePasswordAs(mira.sessionId, mira.cookies, { current: long, next: 'a new password here' }))).toBe(
    'INVALID_PASSWORD',
  );
});
