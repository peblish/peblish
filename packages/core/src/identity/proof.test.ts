import { and, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { db } from '../db/read.ts';
import { authAccount, authSession, authTwoFactor, authUser, authVerification } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { cookieJar } from '../testing/cookie-jar.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedSetting, seedTwoFactor } from '../testing/seed-a.ts';
import { completeSignIn } from './sign-in.ts';
import { recordingTransport, useMailTransport, type MailTransport } from './mail.ts';
import { readPendingSignUp } from './pending.ts';
import { proveByCode, proveByLink, readEmailChallenge, requestEmailProof } from './proof.ts';
import { apiTokens, throttles } from './tables.ts';

let mail: ReturnType<typeof recordingTransport>;

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
  mail = recordingTransport();
  useMailTransport(mail);
});
afterEach(() => useMailTransport(undefined));

const ip = '203.0.113.7';

/** Asks for a proof as a browser would, and waits for its mail: the jar, the code and the link token (null when no mail). */
async function ask(input: string, options: { purpose?: 'sign-in' | 'sign-up'; invite?: string; mails?: number } = {}) {
  const before = mail.sent.length;
  const asked = await requestEmailProof({ input, ip, purpose: options.purpose ?? 'sign-in', invite: options.invite });
  if (!asked.ok) throw new Error(asked.reason);
  const jar = cookieJar(asked.cookies);
  await vi.waitFor(() => expect(mail.sent).toHaveLength(before + (options.mails ?? 1)));
  const sent = mail.sent.length > before ? mail.sent.at(-1) : undefined;
  return {
    jar,
    sent,
    code: sent ? (/^\d{6}$/m.exec(sent.text)?.[0] ?? null) : null,
    token: sent ? (/[?&]token=([^\s&]+)/.exec(sent.text)?.[1] ?? null) : null,
  };
}

test('asking answers alike for an account, a new address and a handle that matches no one; only the mail differs', async () => {
  await seedAccount('mira');
  const replies = await Promise.all(
    ['mira@example.test', 'nobody@example.test', '@ghost'].map((input) => requestEmailProof({ input, ip, purpose: 'sign-in' })),
  );
  const shape = (reply: (typeof replies)[number]) =>
    reply.ok ? reply.cookies.map((cookie) => cookie.replace(/=[^;]*;/, '=<value>;')) : reply.reason;
  expect(new Set(replies.map((reply) => JSON.stringify(shape(reply)))).size).toBe(1);
  await vi.waitFor(() => expect(mail.sent).toHaveLength(2));
  expect(mail.sent.map(({ to, subject }) => ({ to, subject })).sort((a, b) => a.to.localeCompare(b.to))).toEqual([
    { to: 'mira@example.test', subject: 'Sign in to a.peblish.test' },
    { to: 'nobody@example.test', subject: 'Create your a.peblish.test account' },
  ]);
  // Three challenges were written all the same.
  expect(await db().select().from(authVerification)).toHaveLength(3);
});

test('the mail goes out detached: a mail server that never answers does not hold the reply', async () => {
  await seedAccount('mira');
  const stuck: MailTransport = { send: () => new Promise(() => {}) };
  useMailTransport(stuck);
  expect(await requestEmailProof({ input: 'mira@example.test', ip, purpose: 'sign-in' })).toMatchObject({ ok: true });
});

test('the mail carries the link first, then the code', async () => {
  await seedAccount('mira');
  const { sent, code, token } = await ask('mira@example.test');
  const urls = sent!.text.match(/https?:\/\/\S+/g) ?? [];
  expect(urls[0]).toBe(`https://a.peblish.test/auth/email?token=${token}`);
  expect(code).toMatch(/^\d{6}$/);
});

test('a right code signs the member in once; the link of the same challenge is then spent', async () => {
  const mira = await seedAccount('mira');
  const { jar, code, token } = await ask('mira@example.test');
  const proven = await proveByCode({ headers: jar.headers(), code: ` ${code!.slice(0, 3)} ${code!.slice(3)} `, ip });
  expect(proven).toMatchObject({ kind: 'member', userId: mira.userId, wiped: false });
  expect(await proveByCode({ headers: jar.headers(), code: code!, ip })).toMatchObject({ kind: 'refused', reason: 'code.expired' });
  expect(await proveByLink({ token: decodeURIComponent(token!), ip })).toMatchObject({ kind: 'refused', reason: 'link.expired' });
  const signedIn = await completeSignIn(mira.userId, new Headers());
  expect(signedIn).toMatchObject({ ok: true, twoFactor: false });
});

test('the code works only in the browser that asked; the link works anywhere, once', async () => {
  const mira = await seedAccount('mira');
  const { code, token } = await ask('mira@example.test');
  expect(await proveByCode({ headers: new Headers(), code: code!, ip })).toMatchObject({ kind: 'refused', reason: 'code.expired' });
  expect(await proveByLink({ token: decodeURIComponent(token!), ip })).toMatchObject({ kind: 'member', userId: mira.userId });
  expect(await proveByLink({ token: decodeURIComponent(token!), ip })).toMatchObject({ kind: 'refused', reason: 'link.expired' });
  expect(await proveByLink({ token: 'forged.token', ip })).toMatchObject({ kind: 'refused', reason: 'link.expired' });
});

test('five wrong codes end the challenge', async () => {
  await seedAccount('mira');
  const { jar, code } = await ask('mira@example.test');
  const wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 4; i++) {
    const refused = await proveByCode({ headers: jar.headers(), code: wrong, ip });
    expect(refused).toMatchObject({ kind: 'refused', reason: 'code.invalid', cookies: [] });
  }
  const fifth = await proveByCode({ headers: jar.headers(), code: wrong, ip });
  expect(fifth).toMatchObject({ kind: 'refused', reason: 'code.invalid' });
  expect(fifth.cookies[0]).toMatch(/Max-Age=0/);
  expect(await proveByCode({ headers: jar.headers(), code: code!, ip })).toMatchObject({ kind: 'refused', reason: 'code.expired' });
});

test('an expired challenge proves nothing', async () => {
  await seedAccount('mira');
  const { jar, code } = await ask('mira@example.test');
  await writer()
    .update(authVerification)
    .set({ expiresAt: new Date(Date.now() - 1000) });
  expect(await readEmailChallenge(jar.headers())).toBeNull();
  expect(await proveByCode({ headers: jar.headers(), code: code!, ip })).toMatchObject({ kind: 'refused', reason: 'code.expired' });
});

test('a handle is mailed at its account address; the check page shows only what was typed', async () => {
  const mira = await seedAccount('mira');
  const { jar, sent, code } = await ask('@Mira');
  expect(sent?.to).toBe('mira@example.test');
  expect(await readEmailChallenge(jar.headers())).toEqual({ input: '@Mira', purpose: 'sign-in' });
  expect(await proveByCode({ headers: jar.headers(), code: code!, ip })).toMatchObject({ kind: 'member', userId: mira.userId });
});

test('a handle with no account is not mailed, and no code proves it', async () => {
  const { jar } = await ask('@ghost', { mails: 0 });
  expect(await proveByCode({ headers: jar.headers(), code: '123456', ip })).toMatchObject({ kind: 'refused', reason: 'code.invalid' });
});

test('a new address with sign-up on is kept for the Finish step, with the invite it carried', async () => {
  const { jar, code } = await ask('New@Example.test', { purpose: 'sign-up', invite: 'PB-7K2Q-XM4D' });
  const proven = await proveByCode({ headers: jar.headers(), code: code!, ip });
  expect(proven).toMatchObject({ kind: 'new' });
  jar.apply(proven.cookies);
  expect(jar.has('email_challenge')).toBe(false);
  expect(await readPendingSignUp(jar.headers())).toEqual({
    email: 'new@example.test',
    via: 'email',
    googleName: null,
    invite: 'PB-7K2Q-XM4D',
  });
});

test('a new address with sign-up off gets no mail at all, and the same reply', async () => {
  await seedSetting('registration.enabled', false);
  const before = mail.sent.length;
  expect(await requestEmailProof({ input: 'new@example.test', ip, purpose: 'sign-in' })).toMatchObject({ ok: true });
  // The mail goes out detached: give it the time a sent one takes, then make sure none came.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(mail.sent).toHaveLength(before);
});

test('sign-up takes an address only', async () => {
  expect(await requestEmailProof({ input: '@mira', ip, purpose: 'sign-up' })).toEqual({ ok: false, reason: 'email.invalid' });
  expect(await requestEmailProof({ input: '  ', ip, purpose: 'sign-in' })).toEqual({ ok: false, reason: 'email.invalid' });
});

test('asking is throttled visibly per what was typed from one client address, and per client address', async () => {
  for (let i = 0; i < 5; i++)
    expect(await requestEmailProof({ input: 'a@example.test', ip, purpose: 'sign-in' })).toMatchObject({ ok: true });
  expect(await requestEmailProof({ input: 'A@example.test ', ip, purpose: 'sign-in' })).toEqual({ ok: false, reason: 'rate.limited' });
  // The same input from another client address, and another input from this one, are not refused.
  expect(await requestEmailProof({ input: 'a@example.test', ip: '198.51.100.1', purpose: 'sign-in' })).toMatchObject({ ok: true });
  for (let i = 0; i < 14; i++)
    expect(await requestEmailProof({ input: `b${i}@example.test`, ip, purpose: 'sign-in' })).toMatchObject({ ok: true });
  expect(await requestEmailProof({ input: 'c@example.test', ip, purpose: 'sign-in' })).toEqual({ ok: false, reason: 'rate.limited' });
});

test('a handle and its address share no visible budget: spending the handle tells nothing about a guessed address', async () => {
  const mira = await seedAccount('mira');
  for (let i = 0; i < 5; i++) await ask('@mira');
  expect(await requestEmailProof({ input: '@mira', ip, purpose: 'sign-in' })).toEqual({ ok: false, reason: 'rate.limited' });
  // The right address and a wrong guess answer alike; the address's own budget is spent, silently.
  const right = await ask(mira.email, { mails: 0 });
  const guess = await ask('guess@example.test');
  expect(guess.sent?.to).toBe('guess@example.test');
  expect([right.jar.has('email_challenge'), guess.jar.has('email_challenge')]).toEqual([true, true]);
  // The unmailed challenge proves nothing.
  expect(await proveByCode({ headers: right.jar.headers(), code: '123456', ip })).toMatchObject({
    kind: 'refused',
    reason: 'code.invalid',
  });
});

test("codes are throttled visibly per challenge: wrong codes on a handle's challenge leave its address's challenge alone", async () => {
  const mira = await seedAccount('mira');
  const handles = [await ask('@mira'), await ask('@mira')];
  const address = await ask(mira.email);
  // Ten checks on the handle's challenges, past what one shared budget for the address would allow.
  for (const handle of handles) {
    const wrong = handle.code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) await proveByCode({ headers: handle.jar.headers(), code: wrong, ip });
  }
  expect(await proveByCode({ headers: address.jar.headers(), code: address.code!, ip })).toMatchObject({
    kind: 'member',
    userId: mira.userId,
  });
});

test('past 30 wrong codes in a day for an address, its codes read as wrong; the link still works, and new mails carry only it', async () => {
  const mira = await seedAccount('mira');
  const counted = () =>
    db()
      .select({ count: throttles.count })
      .from(throttles)
      .where(and(eq(throttles.scope, 'proof-wrong'), eq(throttles.key, `id:${mira.email}`)));
  // A wrong code counts for the address; a right one is refunded.
  const first = await ask(mira.email);
  await proveByCode({ headers: first.jar.headers(), code: first.code === '000000' ? '000001' : '000000', ip });
  expect(await proveByCode({ headers: first.jar.headers(), code: first.code!, ip })).toMatchObject({ kind: 'member' });
  expect(await counted()).toEqual([{ count: 1 }]);

  // Mailed before the cap: it has a code, which is now refused like a wrong one.
  const capped = await ask(mira.email);
  await writer().update(throttles).set({ count: 30 }).where(eq(throttles.scope, 'proof-wrong'));
  expect(await proveByCode({ headers: capped.jar.headers(), code: capped.code!, ip })).toEqual({
    kind: 'refused',
    reason: 'code.invalid',
    cookies: [],
  });
  expect(await proveByLink({ token: decodeURIComponent(capped.token!), ip })).toMatchObject({ kind: 'member', userId: mira.userId });
  const linkOnly = await ask(mira.email);
  expect(linkOnly.code).toBeNull();
  expect(linkOnly.sent?.text).toContain('Too many wrong codes');
  expect(await proveByLink({ token: decodeURIComponent(linkOnly.token!), ip })).toMatchObject({ kind: 'member', userId: mira.userId });
});

test('an input longer than any address is refused as invalid', async () => {
  expect(await requestEmailProof({ input: `${'a'.repeat(3000)}@example.test`, ip, purpose: 'sign-in' })).toEqual({
    ok: false,
    reason: 'email.invalid',
  });
});

test('proving an unverified address takes every way in its registrant set up, then signs the owner in', async () => {
  const squatter = await seedAccount('squatter', { emailVerified: false });
  await seedTwoFactor(squatter.userId);
  await writer().insert(authAccount).values({ userId: squatter.userId, providerId: 'google', accountId: 'squatters-google', idToken: 'x' });
  await completeSignIn(squatter.userId, new Headers());
  await writer()
    .insert(apiTokens)
    .values({
      userId: squatter.userId,
      actorId: squatter.actorId,
      name: 'bot',
      tokenHash: 'hash',
      tail: 'abcd',
      scopes: ['read'],
      elevated: false,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

  const { jar, code } = await ask(squatter.email);
  expect(await proveByCode({ headers: jar.headers(), code: code!, ip })).toMatchObject({
    kind: 'member',
    userId: squatter.userId,
    wiped: true,
  });
  expect(await db().select().from(authAccount).where(eq(authAccount.userId, squatter.userId))).toEqual([]);
  expect(await db().select().from(authSession).where(eq(authSession.userId, squatter.userId))).toEqual([]);
  expect(await db().select().from(authTwoFactor).where(eq(authTwoFactor.userId, squatter.userId))).toEqual([]);
  expect(
    await db()
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, squatter.userId), isNull(apiTokens.revokedAt))),
  ).toEqual([]);
  const [user] = await db().select().from(authUser).where(eq(authUser.id, squatter.userId));
  expect(user).toMatchObject({ emailVerified: true, twoFactorEnabled: false });
});

test('proving a verified address leaves its password and two-factor alone', async () => {
  const mira = await seedAccount('mira');
  await seedTwoFactor(mira.userId);
  const { jar, code } = await ask(mira.email);
  expect(await proveByCode({ headers: jar.headers(), code: code!, ip })).toMatchObject({ kind: 'member', wiped: false });
  expect(await db().select().from(authAccount).where(eq(authAccount.userId, mira.userId))).toHaveLength(1);
  expect(await completeSignIn(mira.userId, new Headers())).toMatchObject({ ok: true, twoFactor: true });
});
