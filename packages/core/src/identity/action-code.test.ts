import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { db } from '../db/read.ts';
import { authAccount, authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { cookieJar } from '../testing/cookie-jar.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedTwoFactor } from '../testing/seed-a.ts';
import { checkActionCode, requestActionCode, type ActionCodeAction } from './action-code.ts';
import { auth, authErrorCode } from './auth.ts';
import { recordingTransport, useMailTransport } from './mail.ts';
import { currentSession } from './session.ts';
import { addPassword, signInMethods, unlinkGoogle } from './sign-in-methods.ts';
import { completeSignIn } from './sign-in.ts';
import { pendingTotp, startTotpSetup, turnOffTwoFactor } from './two-factor.ts';

let mail: ReturnType<typeof recordingTransport>;
const ip = '203.0.113.7';

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
  mail = recordingTransport();
  useMailTransport(mail);
});
afterEach(() => useMailTransport(undefined));

/** A signed-in member, without a password unless `password`: the session's headers and id. */
async function member(name: string, { password = false } = {}) {
  const account = await seedAccount(name);
  if (!password) await writer().delete(authAccount).where(eq(authAccount.userId, account.userId));
  const signedIn = await completeSignIn(account.userId, new Headers());
  if (!signedIn.ok) throw new Error(signedIn.reason);
  const headers = cookieJar(signedIn.cookies).headers();
  const session = await currentSession(headers);
  return { ...account, headers, sessionId: session!.sessionId };
}

/** Asks for a code and reads it from the mail. */
async function mailedCode(person: { userId: string; sessionId: string }, action: ActionCodeAction) {
  const asked = await requestActionCode({ userId: person.userId, sessionId: person.sessionId, action, ip });
  expect(asked).toMatchObject({ ok: true });
  return /^\d{6}$/m.exec(mail.sent.at(-1)!.text)?.[0] ?? '';
}

test('a code works once, for its session and action only', async () => {
  const ana = await member('ana');
  const code = await mailedCode(ana, 'delete');
  expect(mail.sent.at(-1)).toMatchObject({ to: 'ana@example.test', subject: 'Your a.peblish.test code' });
  expect(mail.sent.at(-1)!.text).toContain('delete your account');
  const check = (overrides: Partial<Parameters<typeof checkActionCode>[0]>) =>
    checkActionCode({ userId: ana.userId, sessionId: ana.sessionId, action: 'delete', code, ip, ...overrides });
  expect(await check({ action: 'two-factor-off' })).toEqual({ ok: false, reason: 'code.expired' });
  expect(await check({ sessionId: '00000000-0000-7000-8000-000000000009' })).toEqual({ ok: false, reason: 'code.expired' });
  expect(await check({})).toEqual({ ok: true });
  expect(await check({})).toEqual({ ok: false, reason: 'code.expired' });
});

test('five wrong codes end it; a new request replaces it', async () => {
  const ana = await member('ana');
  const code = await mailedCode(ana, 'delete');
  const wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++)
    expect(await checkActionCode({ userId: ana.userId, sessionId: ana.sessionId, action: 'delete', code: wrong, ip })).toEqual({
      ok: false,
      reason: 'code.invalid',
    });
  expect(await checkActionCode({ userId: ana.userId, sessionId: ana.sessionId, action: 'delete', code, ip })).toEqual({
    ok: false,
    reason: 'code.expired',
  });
  const first = await mailedCode(ana, 'delete');
  const second = await mailedCode(ana, 'delete');
  if (first !== second)
    expect(await checkActionCode({ userId: ana.userId, sessionId: ana.sessionId, action: 'delete', code: first, ip })).toEqual({
      ok: false,
      reason: 'code.invalid',
    });
  expect(await checkActionCode({ userId: ana.userId, sessionId: ana.sessionId, action: 'delete', code: second, ip })).toEqual({ ok: true });
});

test('two-factor without a password: an emailed code turns it on and off, a typed "password" never does', async () => {
  const ana = await member('ana');
  const refusal = (attempt: Promise<unknown>) => attempt.then(() => 'accepted', authErrorCode);
  expect(await refusal(startTotpSetup(ana.sessionId, ana.userId, ana.headers, 'any string at all'))).toBe('INVALID_PASSWORD');
  expect(await refusal(startTotpSetup(ana.sessionId, ana.userId, ana.headers, { code: '000000', ip }))).toBe('code.expired');
  await startTotpSetup(ana.sessionId, ana.userId, ana.headers, { code: await mailedCode(ana, 'two-factor-on'), ip });
  expect(await pendingTotp(ana.userId, ana.sessionId, ana.email)).not.toBeNull();

  await seedTwoFactor(ana.userId);
  expect(await refusal(turnOffTwoFactor(ana.userId, ana.headers, 'any string at all'))).toBe('INVALID_PASSWORD');
  await turnOffTwoFactor(ana.userId, ana.headers, { code: await mailedCode(ana, 'two-factor-off'), ip });
  const [user] = await db().select({ on: authUser.twoFactorEnabled }).from(authUser).where(eq(authUser.id, ana.userId));
  expect(user?.on).toBe(false);
});

test('a member with a password cannot use a code in its place', async () => {
  const mira = await member('mira', { password: true });
  const code = await mailedCode(mira, 'two-factor-on');
  const refused = await startTotpSetup(mira.sessionId, mira.userId, mira.headers, { code, ip }).then(() => 'accepted', authErrorCode);
  expect(refused).toBe('INVALID_PASSWORD');
});

test('adding a password: checked length, then the code, then sign-in with it works', async () => {
  const ana = await member('ana');
  expect(await signInMethods(ana.userId)).toEqual({ email: 'ana@example.test', hasPassword: false, google: null });
  const base = { userId: ana.userId, sessionId: ana.sessionId, headers: ana.headers, ip };
  expect(await addPassword({ ...base, password: 'short', code: '000000' })).toEqual({ ok: false, reason: 'password.too_short' });
  expect(await addPassword({ ...base, password: 'a long new password', code: '000000' })).toEqual({ ok: false, reason: 'code.expired' });
  const code = await mailedCode(ana, 'add-password');
  expect(await addPassword({ ...base, password: 'a long new password', code })).toMatchObject({ ok: true });
  expect((await signInMethods(ana.userId)).hasPassword).toBe(true);
  const signedIn = await (await auth()).api.signInEmail({ body: { email: ana.email, password: 'a long new password' } });
  expect(signedIn.user.id).toBe(ana.userId);

  const again = await mailedCode(ana, 'add-password');
  expect(await addPassword({ ...base, password: 'another long password', code: again })).toEqual({
    ok: false,
    reason: 'password.already_set',
  });
});

test('unlinking Google leaves the other ways in', async () => {
  const mira = await member('mira', { password: true });
  await writer().insert(authAccount).values({ userId: mira.userId, providerId: 'google', accountId: 'sub', idToken: null });
  expect((await signInMethods(mira.userId)).google).toEqual({ email: 'mira@example.test' });
  await unlinkGoogle(mira.userId);
  expect(await signInMethods(mira.userId)).toEqual({ email: 'mira@example.test', hasPassword: true, google: null });
});

test('asking for codes is throttled per account', async () => {
  const ana = await member('ana');
  for (let i = 0; i < 5; i++) await mailedCode(ana, 'delete');
  expect(await requestActionCode({ userId: ana.userId, sessionId: ana.sessionId, action: 'delete', ip })).toEqual({
    ok: false,
    reason: 'rate.limited',
  });
  await vi.waitFor(() => expect(mail.sent).toHaveLength(5));
});
