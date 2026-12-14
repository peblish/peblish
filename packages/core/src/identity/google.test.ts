import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { db } from '../db/read.ts';
import { authAccount } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { cookieJar } from '../testing/cookie-jar.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedSetting, seedTwoFactor } from '../testing/seed-a.ts';
import { recordingTransport, useMailTransport } from './mail.ts';
import { finishGoogle, googleEnabled, startGoogle, useGoogleProvider, type GoogleProvider } from './google.ts';
import { readPendingSignUp } from './pending.ts';
import { requestActionCode } from './action-code.ts';
import { signInMethods } from './sign-in-methods.ts';

const clientId = 'peblish-test.apps.googleusercontent.com';
const ip = '203.0.113.7';

/** What the stub's Google says about whoever signs in next. */
let person: Record<string, unknown>;
let exchanged: { code: string; codeVerifier: string | undefined; redirectURI: string }[];
const jwt = (claims: Record<string, unknown>) =>
  ['{"alg":"RS256"}', JSON.stringify(claims)].map((part) => Buffer.from(part).toString('base64url')).join('.') + '.signature';

const stub: GoogleProvider = {
  async createAuthorizationURL({ state, codeVerifier, redirectURI }) {
    const url = new URL('https://accounts.google.test/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ state, redirect_uri: redirectURI, verifier: codeVerifier ?? '' }).toString();
    return url;
  },
  async validateAuthorizationCode({ code, codeVerifier, redirectURI }) {
    exchanged.push({ code, codeVerifier, redirectURI });
    if (code === 'bad') throw new Error('invalid_grant');
    return { tokenType: 'Bearer', accessToken: 'access', idToken: jwt(person) };
  },
};

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
  useGoogleProvider({ clientId, provider: stub });
  exchanged = [];
  person = {
    sub: 'sub-ana',
    email: 'ana@example.test',
    email_verified: true,
    name: 'Ana',
    iss: 'https://accounts.google.com',
    aud: clientId,
  };
});
afterEach(() => {
  useGoogleProvider(undefined);
  useMailTransport(undefined);
});

/** One round trip: start, then Google's return with `code` (or an error), in one browser. */
async function roundTrip(
  options: { code?: string; error?: string; invite?: string; session?: { userId: string; sessionId: string } } = {},
) {
  const started = await startGoogle({ intent: 'sign-in', ip, invite: options.invite, redirect: '/c/lanterns' });
  if (!started.ok) throw new Error(started.reason);
  const jar = cookieJar(started.cookies);
  const state = new URL(started.url).searchParams.get('state') ?? '';
  const query = options.error ? { state, error: options.error } : { state, code: options.code ?? 'good' };
  const outcome = await finishGoogle({ query, headers: jar.headers(), session: options.session ?? null });
  jar.apply(outcome.cookies);
  return { started, jar, state, outcome };
}

test('off unless configured', async () => {
  useGoogleProvider(null);
  expect(await googleEnabled()).toBe(false);
  useGoogleProvider({ clientId, provider: stub });
  expect(await googleEnabled()).toBe(true);
});

test('the round trip uses PKCE and our return URI; a member by address gets the Google account linked, then signs in by it', async () => {
  const ana = await seedAccount('ana');
  const { started, outcome, jar } = await roundTrip();
  const url = new URL(started.url);
  expect(url.searchParams.get('redirect_uri')).toBe('https://a.peblish.test/auth/google/return');
  expect(exchanged).toEqual([
    { code: 'good', codeVerifier: url.searchParams.get('verifier'), redirectURI: 'https://a.peblish.test/auth/google/return' },
  ]);
  expect(outcome).toMatchObject({ kind: 'member', userId: ana.userId, wiped: false, redirect: '/c/lanterns' });
  expect(jar.has('google_state')).toBe(false);
  expect((await signInMethods(ana.userId)).google).toEqual({ email: 'ana@example.test' });

  // Google's address changes; the linked account still signs Ana in.
  person = { ...person, email: 'ana.new@example.test' };
  expect((await roundTrip()).outcome).toMatchObject({ kind: 'member', userId: ana.userId });
});

test('a member with two-factor on signs in by address, but Google is not linked before two-factor is passed', async () => {
  const ana = await seedAccount('ana');
  await seedTwoFactor(ana.userId);
  expect((await roundTrip()).outcome).toMatchObject({ kind: 'member', userId: ana.userId, wiped: false });
  expect((await signInMethods(ana.userId)).google).toBeNull();
});

test('a new address with sign-up on waits for the Finish step with the Google name and the invite', async () => {
  const { outcome, jar } = await roundTrip({ invite: 'PB-7K2Q-XM4D' });
  expect(outcome).toMatchObject({ kind: 'new' });
  expect(await readPendingSignUp(jar.headers())).toEqual({
    email: 'ana@example.test',
    via: 'google',
    googleName: 'Ana',
    invite: 'PB-7K2Q-XM4D',
  });
});

test('a new address with sign-up off is paused', async () => {
  await seedSetting('registration.enabled', false);
  expect((await roundTrip()).outcome).toMatchObject({ kind: 'paused', email: 'ana@example.test' });
});

test('an unverified local account with the address is claimed first', async () => {
  const squatter = await seedAccount('ana', { emailVerified: false });
  expect((await roundTrip()).outcome).toMatchObject({ kind: 'member', userId: squatter.userId, wiped: true });
  const logins = await db().select({ providerId: authAccount.providerId }).from(authAccount).where(eq(authAccount.userId, squatter.userId));
  expect(logins).toEqual([{ providerId: 'google' }]);
});

test('refusals: cancelled, unverified, a failed exchange, a foreign audience, a forged or reused state', async () => {
  // A refusal after the state was read carries the trip's redirect and invite back, for a retry.
  expect((await roundTrip({ error: 'access_denied', invite: 'PB-7K2Q-XM4D' })).outcome).toEqual({
    kind: 'refused',
    reason: 'google.cancelled',
    redirect: '/c/lanterns',
    invite: 'PB-7K2Q-XM4D',
    cookies: [expect.stringMatching(/Max-Age=0/)],
  });
  expect((await roundTrip({ code: 'bad' })).outcome).toMatchObject({ kind: 'refused', reason: 'google.failed' });
  person = { ...person, email_verified: false };
  expect((await roundTrip()).outcome).toMatchObject({ kind: 'refused', reason: 'google.unverified' });
  person = { ...person, email_verified: true, aud: 'someone-else' };
  expect((await roundTrip()).outcome).toMatchObject({ kind: 'refused', reason: 'google.failed' });
  person = { ...person, aud: clientId };

  const started = await startGoogle({ intent: 'sign-in', ip });
  if (!started.ok) throw new Error(started.reason);
  const state = new URL(started.url).searchParams.get('state') ?? '';
  const other = await startGoogle({ intent: 'sign-in', ip });
  if (!other.ok) throw new Error(other.reason);
  const finish = (cookies: string[]) =>
    finishGoogle({ query: { state, code: 'good' }, headers: cookieJar(cookies).headers(), session: null });
  // Another browser's state, a forged cookie, then the right one twice.
  expect(await finish(other.cookies)).toMatchObject({ reason: 'google.failed', redirect: null, invite: null });
  expect(await finish([started.cookies[0]!.replace(/\.[^.;]*;/, '.forged;')])).toMatchObject({ reason: 'google.failed' });
  expect(await finish(started.cookies)).toMatchObject({ kind: 'new' });
  expect(await finish(started.cookies)).toMatchObject({ reason: 'google.failed' });
});

test('linking from settings: confirmed by the password, bound to the session, one account per Google account', async () => {
  const mira = await seedAccount('mira');
  const session = { userId: mira.userId, sessionId: '00000000-0000-7000-8000-000000000001' };
  expect(await startGoogle({ intent: 'link', ip, ...session, confirmation: { password: 'wrong password!' } })).toEqual({
    ok: false,
    reason: 'password.wrong',
  });
  expect(await startGoogle({ intent: 'link', ip, ...session, confirmation: { code: '123456' } })).toEqual({
    ok: false,
    reason: 'password.wrong',
  });

  const link = async (signedIn: { userId: string; sessionId: string } | null) => {
    const started = await startGoogle({
      intent: 'link',
      ip,
      ...session,
      confirmation: { password: mira.password },
      redirect: '/settings/security',
    });
    if (!started.ok) throw new Error(started.reason);
    const state = new URL(started.url).searchParams.get('state') ?? '';
    return finishGoogle({ query: { state, code: 'good' }, headers: cookieJar(started.cookies).headers(), session: signedIn });
  };
  expect(await link({ ...session, sessionId: '00000000-0000-7000-8000-000000000002' })).toMatchObject({ reason: 'google.session_changed' });
  expect(await link(session)).toMatchObject({ kind: 'linked', redirect: '/settings/security' });
  expect((await signInMethods(mira.userId)).google).toEqual({ email: 'ana@example.test' });

  const other = await seedAccount('other');
  const started = await startGoogle({
    intent: 'link',
    ip,
    userId: other.userId,
    sessionId: session.sessionId,
    confirmation: { password: other.password },
  });
  if (!started.ok) throw new Error(started.reason);
  const state = new URL(started.url).searchParams.get('state') ?? '';
  const outcome = await finishGoogle({
    query: { state, code: 'good' },
    headers: cookieJar(started.cookies).headers(),
    session: { userId: other.userId, sessionId: session.sessionId },
  });
  expect(outcome).toMatchObject({ kind: 'refused', reason: 'google.linked_elsewhere' });
});

test('a member without a password links Google with the emailed link-google code', async () => {
  const mail = recordingTransport();
  useMailTransport(mail);
  const mira = await seedAccount('mira');
  await writer().delete(authAccount).where(eq(authAccount.userId, mira.userId));
  const sessionId = '00000000-0000-7000-8000-000000000003';
  expect(await startGoogle({ intent: 'link', ip, userId: mira.userId, sessionId, confirmation: { password: 'anything at all' } })).toEqual({
    ok: false,
    reason: 'code.invalid',
  });
  await requestActionCode({ userId: mira.userId, sessionId, action: 'link-google', ip });
  await vi.waitFor(() => expect(mail.sent).toHaveLength(1));
  const code = /^\d{6}$/m.exec(mail.sent[0]!.text)?.[0] ?? '';
  expect(await startGoogle({ intent: 'link', ip, userId: mira.userId, sessionId, confirmation: { code } })).toMatchObject({ ok: true });
});
