import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// The security page's POST handler and its request contract (PR #26): each form's intent is its
// submit button's, a revoke form names its session in the address (?session=), and the handler
// reads the address under the body, which wins. Better-auth, the session store, the throttle and
// the sign-in methods' core (emailed action codes, Google, adding a password) are stubbed; the
// sessions below belong to two accounts, so a test can see whose session ended.

const mine = { userId: '019a0000-0000-7000-8000-0000000000a1', actorId: '019a0000-0000-7000-8000-0000000000a2' };
const theirs = { userId: '019a0000-0000-7000-8000-0000000000b1' };
const current = '019a0000-0000-7000-8000-0000000000a3';
const laptop = '019a0000-0000-7000-8000-0000000000a4';
const phone = '019a0000-0000-7000-8000-0000000000a5';
const stranger = '019a0000-0000-7000-8000-0000000000b4';

const sessions = vi.hoisted(() => new Map<string, string>());
const owners = () => Object.fromEntries([...sessions].sort());
const core = vi.hoisted(() => ({
  revokeSession: vi.fn(),
  revokeOtherSessions: vi.fn(),
  turnOffTwoFactor: vi.fn(),
  changePasswordAs: vi.fn(),
  startTotpSetup: vi.fn(),
  confirmTotpSetup: vi.fn(),
  requestActionCode: vi.fn(),
  addPassword: vi.fn(),
  startGoogle: vi.fn(),
  unlinkGoogle: vi.fn(),
  lastUsableAdmin: vi.fn(),
}));
/** The page's own password throttle (wrong passwords count; core throttles emailed codes itself). */
const throttle = vi.hoisted(() => ({ attempt: vi.fn() }));
vi.mock('@peblish/core/identity/session', () => ({ revokeSession: core.revokeSession, deviceSessions: async () => [] }));
vi.mock('@peblish/core/identity/auth', () => ({
  auth: async () => ({ api: { revokeOtherSessions: core.revokeOtherSessions } }),
  authErrorCode: (error: unknown) => (error instanceof Error && error.message.startsWith('auth:') ? error.message.slice(5) : undefined),
}));
vi.mock('@peblish/core/identity/two-factor', () => ({
  changePasswordAs: core.changePasswordAs,
  turnOffTwoFactor: core.turnOffTwoFactor,
  startTotpSetup: core.startTotpSetup,
  confirmTotpSetup: core.confirmTotpSetup,
  pendingTotp: async () => null,
  takeRecoveryCodes: async () => null,
}));
vi.mock('@peblish/core/identity/throttle', () => ({ attempt: throttle.attempt }));
vi.mock('@peblish/core/identity/last-admin', () => ({ lastUsableAdmin: core.lastUsableAdmin }));
vi.mock('@peblish/core/identity/action-code', () => ({ requestActionCode: core.requestActionCode }));
vi.mock('@peblish/core/identity/sign-in-methods', () => ({
  addPassword: core.addPassword,
  unlinkGoogle: core.unlinkGoogle,
  signInMethods: async () => ({ email: 'mira@example.test', hasPassword: false, google: null }),
}));
vi.mock('@peblish/core/identity/google', () => ({ googleEnabled: async () => true, startGoogle: core.startGoogle }));
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: async () => ({ host: 'disc.test' }) }));
const signedIn = vi.hoisted(() => ({ session: null as CurrentSession | null }));
vi.mock('../../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../../server/auth.ts')>();
  return {
    ...real,
    formSession: async (request: Request) => real.withSession(request, signedIn.session),
    clientIp: () => '203.0.113.9',
    forwardedHeaders: () => new Headers(),
  };
});
const { Route } = await import('./index.tsx');

const handlers = Route.options.server?.handlers;
const handlePost = typeof handlers === 'object' && handlers && 'POST' in handlers ? handlers.POST : undefined;
if (typeof handlePost !== 'function') throw new Error('the security route has no POST handler');
const handle = handlePost;

beforeEach(() => {
  core.lastUsableAdmin.mockReset().mockResolvedValue(false);
  sessions.clear();
  for (const id of [current, laptop, phone]) sessions.set(id, mine.userId);
  sessions.set(stranger, theirs.userId);
  signedIn.session = {
    view: { ...mine, name: 'mira', displayName: null, siteRole: 'user', emailVerified: true, twoFactorEnabled: true, ageDeclaredAt: null },
    sessionId: current,
    email: 'mira@example.test',
    role: 'user',
    sessionCreatedAt: new Date(),
    setCookies: [],
  };
  // As core's revokeSession: only a session of the given account ends.
  core.revokeSession
    .mockReset()
    .mockImplementation(async (userId: string, id: string) => sessions.get(id) === userId && sessions.delete(id));
  core.revokeOtherSessions.mockReset().mockImplementation(async () => {
    for (const [id, owner] of sessions) if (owner === mine.userId && id !== current) sessions.delete(id);
  });
  core.turnOffTwoFactor.mockReset().mockResolvedValue([]);
  core.changePasswordAs.mockReset().mockResolvedValue([]);
  core.startTotpSetup.mockReset().mockResolvedValue(undefined);
  core.confirmTotpSetup.mockReset().mockResolvedValue([]);
  core.requestActionCode.mockReset().mockResolvedValue({ ok: true, email: 'mira@example.test' });
  core.addPassword.mockReset().mockResolvedValue({ ok: true, cookies: ['session=fresh'] });
  core.startGoogle
    .mockReset()
    .mockResolvedValue({ ok: true, url: 'https://accounts.google.test/auth?state=s', cookies: ['google_state=s'] });
  core.unlinkGoogle.mockReset().mockResolvedValue(undefined);
  throttle.attempt.mockReset().mockResolvedValue({ allowed: true, refund: async () => {} });
});

/** A post to /settings/security with `address` as its query and `body` as its form, from this site unless `origin` says otherwise. */
async function post(address: Record<string, string>, body: Record<string, string>, origin = 'https://disc.test'): Promise<Response> {
  const query = new URLSearchParams(address).toString();
  const url = `https://disc.test/settings/security${query ? `?${query}` : ''}`;
  const headers = new Headers({ host: 'disc.test', origin });
  const request = new Request(url, { method: 'POST', headers, body: new URLSearchParams(body) });
  // Only `request` is read; the router's other context fields do not matter here.
  const answer = await handle({ request } as Parameters<typeof handle>[0]);
  if (!(answer instanceof Response)) throw new Error('the handler did not answer with a Response');
  return answer;
}
const where = (response: Response) => [response.status, response.headers.get('location')];
const calls = () =>
  Object.fromEntries(
    Object.entries(core)
      .map(([name, fn]) => [name, fn.mock.calls.length])
      .filter(([, count]) => count !== 0),
  );

test('the body’s intent wins over the address’s', async () => {
  // A revoke form's address with a password form's body: the password changes, no session ends.
  const answer = await post({ intent: 'revoke', session: laptop }, { intent: 'password', current: 'old', next: 'a new long password' });
  expect(where(answer)).toEqual([303, '/settings/security?saved=password']);
  expect(calls()).toEqual({ changePasswordAs: 1 });
  // Two-factor off in the address, revoke in the body: only the session ends.
  await post({ intent: 'totp-off', password: 'x' }, { intent: 'revoke', session: laptop });
  expect(calls()).toEqual({ changePasswordAs: 1, revokeSession: 1 });
  expect(core.turnOffTwoFactor).not.toHaveBeenCalled();
  expect(owners()).toEqual({ [current]: mine.userId, [phone]: mine.userId, [stranger]: theirs.userId });
});

test('the body’s session id wins over the address’s, in both directions, and only ever as the signed-in account', async () => {
  await post({ session: laptop }, { intent: 'revoke', session: phone });
  expect(Object.keys(owners())).toEqual([laptop, current, stranger].sort());
  await post({ session: phone }, { intent: 'revoke', session: laptop });
  expect(Object.keys(owners())).toEqual([current, stranger].sort());
  expect(core.revokeSession.mock.calls).toEqual([
    [mine.userId, phone],
    [mine.userId, laptop],
  ]);
});

test('another account’s session cannot be revoked from here, whichever field names it', async () => {
  for (const [address, body] of [
    [{ session: stranger }, { intent: 'revoke' }],
    [{ session: laptop }, { intent: 'revoke', session: stranger }],
    [
      { session: stranger, userId: theirs.userId },
      { intent: 'revoke', userId: theirs.userId },
    ],
  ] as const) {
    const answer = await post(address, body);
    // Nothing to report: the page comes back as it would for a session that already ended.
    expect([address, ...where(answer)]).toEqual([address, 303, '/settings/security']);
  }
  expect(core.revokeSession.mock.calls.every(([userId]) => userId === mine.userId)).toBe(true);
  expect(owners()).toEqual({ [current]: mine.userId, [laptop]: mine.userId, [phone]: mine.userId, [stranger]: theirs.userId });
});

test('a missing or unknown intent, or a revoke without a session id, is refused and changes nothing', async () => {
  const refused = [303, '/settings/security?error=form.invalid'];
  for (const [address, body] of [
    [{}, { password: 'x' }],
    [{ session: laptop }, {}],
    [{ intent: 'delete' }, { password: 'x' }],
    [{ intent: 'revoke', session: laptop }, { intent: 'revoke-all' }],
    [{ intent: 'revoke' }, {}],
    [{ intent: 'revoke', session: 'not-a-uuid' }, {}],
    [{ intent: 'password' }, { current: 'only one of the two' }],
    // A confirmed form needs the password or the emailed code, and a code goes out only for the actions this page has.
    [{ intent: 'totp-start' }, {}],
    [{ intent: 'totp-off' }, {}],
    [{ intent: 'google-link' }, {}],
    [{ intent: 'add-password' }, { next: 'a new long password' }],
    [{ intent: 'send-code' }, { for: 'delete' }],
    [{ intent: 'send-code' }, {}],
  ] as const) {
    expect([address, body, ...where(await post(address, body))]).toEqual([address, body, ...refused]);
  }
  expect(calls()).toEqual({});
  expect(Object.keys(owners())).toHaveLength(4);
});

test('a cross-origin post is refused before anything is read, even with every field in the address', async () => {
  const addresses: Record<string, string>[] = [
    { intent: 'revoke', session: laptop },
    { intent: 'revoke-others' },
    { intent: 'totp-off', password: 'x' },
  ];
  for (const address of addresses) {
    for (const origin of ['https://evil.example', 'null'])
      expect([address, origin, (await post(address, {}, origin)).status]).toEqual([address, origin, 403]);
  }
  expect(calls()).toEqual({});
  expect(Object.keys(owners())).toHaveLength(4);
});

test('the redirect stays on the security page whatever the address says', async () => {
  const hostile = { redirect: 'https://evil.example/', back: '//evil.example/', next: '/elsewhere', form: 'x', error: 'y' };
  const outcomes = [
    await post(hostile, { intent: 'revoke', session: laptop }),
    await post(hostile, { intent: 'revoke-others' }),
    await post(hostile, { intent: 'totp-off', password: 'right' }),
    await post(hostile, { intent: 'totp-start', password: 'right' }),
    await post(hostile, { intent: 'totp-verify', code: '123 456' }),
    await post(hostile, { intent: 'password', current: 'right', next: 'a new long password' }),
    await post(hostile, { intent: 'nothing' }),
  ];
  expect(outcomes.map((answer) => answer.headers.get('location'))).toEqual([
    '/settings/security',
    '/settings/security',
    '/settings/security',
    '/settings/security',
    '/settings/security',
    '/settings/security?saved=password',
    '/settings/security?error=form.invalid',
  ]);
  // A refusal from better-auth comes back to the page too, naming the form it belongs to.
  core.turnOffTwoFactor.mockRejectedValueOnce(new Error('auth:INVALID_PASSWORD'));
  expect(where(await post(hostile, { intent: 'totp-off', password: 'wrong' }))).toEqual([
    303,
    '/settings/security?error=password.wrong&form=totp-off',
  ]);
  signedIn.session = null;
  expect(where(await post(hostile, { intent: 'revoke-others' }))).toEqual([303, '/auth/sign-in?redirect=%2Fsettings%2Fsecurity']);
});

// A member without a password (signed up with Google or an emailed code) confirms with a code core mails on request.

test('Send a code mails one for the action named, bound to this session, and the page says where it went', async () => {
  const outcomes = [];
  for (const action of ['two-factor-on', 'two-factor-off', 'add-password', 'link-google'])
    outcomes.push(where(await post({}, { intent: 'send-code', for: action })));
  expect(outcomes).toEqual([
    [303, '/settings/security?sent=two-factor-on#two-factor'],
    [303, '/settings/security?sent=two-factor-off#two-factor'],
    [303, '/settings/security?sent=add-password#sec-password'],
    [303, '/settings/security?link=google&sent=link-google#link-google'],
  ]);
  expect(core.requestActionCode.mock.calls.map(([request]) => request)).toEqual(
    ['two-factor-on', 'two-factor-off', 'add-password', 'link-google'].map((action) => ({
      userId: mine.userId,
      sessionId: current,
      action,
      ip: '203.0.113.9',
    })),
  );
  // A refusal (the throttle, a mail that did not go) shows on the form the code was for.
  core.requestActionCode.mockResolvedValueOnce({ ok: false, reason: 'rate.limited' });
  expect(where(await post({}, { intent: 'send-code', for: 'two-factor-on' }))).toEqual([
    303,
    '/settings/security?error=rate.limited&form=totp-start',
  ]);
  core.requestActionCode.mockResolvedValueOnce({ ok: false, reason: 'mail.failed' });
  expect(where(await post({}, { intent: 'send-code', for: 'link-google' }))).toEqual([
    303,
    '/settings/security?error=mail.failed&form=google-link&link=google',
  ]);
});

test('two-factor on and off take the emailed code as { code, ip }, outside the page’s password throttle', async () => {
  expect(where(await post({}, { intent: 'totp-start', code: '123456' }))).toEqual([303, '/settings/security']);
  expect(core.startTotpSetup).toHaveBeenCalledWith(current, mine.userId, expect.any(Headers), { code: '123456', ip: '203.0.113.9' });
  expect(where(await post({}, { intent: 'totp-off', code: '654321' }))).toEqual([303, '/settings/security']);
  expect(core.turnOffTwoFactor).toHaveBeenCalledWith(mine.userId, expect.any(Headers), { code: '654321', ip: '203.0.113.9' });
  expect(throttle.attempt).not.toHaveBeenCalled();
  // The password still goes as a string, counted here.
  await post({}, { intent: 'totp-start', password: 'right' });
  expect(core.startTotpSetup).toHaveBeenLastCalledWith(current, mine.userId, expect.any(Headers), 'right');
  expect(throttle.attempt).toHaveBeenCalledTimes(1);
});

test('a refused emailed code comes back as its own error on its form, still saying a code was sent', async () => {
  core.startTotpSetup.mockRejectedValueOnce(new Error('auth:code.invalid'));
  expect(where(await post({}, { intent: 'totp-start', code: '000000' }))).toEqual([
    303,
    '/settings/security?error=code.invalid&form=totp-start&sent=two-factor-on',
  ]);
  core.turnOffTwoFactor.mockRejectedValueOnce(new Error('auth:code.expired'));
  expect(where(await post({}, { intent: 'totp-off', code: '000000' }))).toEqual([
    303,
    '/settings/security?error=code.expired&form=totp-off&sent=two-factor-off',
  ]);
  core.turnOffTwoFactor.mockRejectedValueOnce(new Error('auth:rate.limited'));
  expect(where(await post({}, { intent: 'totp-off', code: '000000' }))).toEqual([
    303,
    '/settings/security?error=rate.limited&form=totp-off&sent=two-factor-off',
  ]);
  // A password refused for an account without one reads as a wrong password, with no sent flag.
  core.startTotpSetup.mockRejectedValueOnce(new Error('auth:INVALID_PASSWORD'));
  expect(where(await post({}, { intent: 'totp-start', password: 'guess' }))).toEqual([
    303,
    '/settings/security?error=password.wrong&form=totp-start',
  ]);
});

test('Add a password passes the new password and the code to core, and its cookies on', async () => {
  const answer = await post({}, { intent: 'add-password', next: 'a new long password', code: '123456' });
  expect(where(answer)).toEqual([303, '/settings/security?saved=password-added']);
  expect(answer.headers.getSetCookie()).toEqual(['session=fresh']);
  expect(core.addPassword).toHaveBeenCalledWith({
    userId: mine.userId,
    sessionId: current,
    headers: expect.any(Headers),
    password: 'a new long password',
    code: '123456',
    ip: '203.0.113.9',
  });
  core.addPassword.mockResolvedValueOnce({ ok: false, reason: 'password.too_short' });
  expect(where(await post({}, { intent: 'add-password', next: 'short', code: '123456' }))).toEqual([
    303,
    '/settings/security?error=password.too_short&form=add-password&sent=add-password',
  ]);
});

test('Link Google is confirmed in core with the password or the code, then the browser goes to Google', async () => {
  const answer = await post({}, { intent: 'google-link', password: 'right' });
  expect(where(answer)).toEqual([303, 'https://accounts.google.test/auth?state=s']);
  expect(answer.headers.getSetCookie()).toEqual(['google_state=s']);
  await post({}, { intent: 'google-link', code: '123456' });
  expect(core.startGoogle.mock.calls.map(([start]) => start)).toEqual([
    {
      intent: 'link',
      userId: mine.userId,
      sessionId: current,
      confirmation: { password: 'right' },
      ip: '203.0.113.9',
      redirect: '/settings/security?google=linked',
    },
    {
      intent: 'link',
      userId: mine.userId,
      sessionId: current,
      confirmation: { code: '123456' },
      ip: '203.0.113.9',
      redirect: '/settings/security?google=linked',
    },
  ]);
  // confirmAction counts Link Google's password itself.
  expect(throttle.attempt).not.toHaveBeenCalled();
  core.startGoogle.mockResolvedValueOnce({ ok: false, reason: 'password.wrong' });
  expect(where(await post({}, { intent: 'google-link', password: 'wrong' }))).toEqual([
    303,
    '/settings/security?error=password.wrong&form=google-link&link=google',
  ]);
  core.startGoogle.mockResolvedValueOnce({ ok: false, reason: 'code.expired' });
  expect(where(await post({}, { intent: 'google-link', code: '000000' }))).toEqual([
    303,
    '/settings/security?error=code.expired&form=google-link&link=google&sent=link-google',
  ]);
});

test('Unlink removes the signed-in account’s Google login', async () => {
  expect(where(await post({ userId: theirs.userId }, { intent: 'google-unlink' }))).toEqual([
    303,
    '/settings/security?saved=google-unlinked',
  ]);
  expect(core.unlinkGoogle.mock.calls).toEqual([[mine.userId]]);
});

test('the last usable admin is told to make another admin first, before a password attempt is counted', async () => {
  core.lastUsableAdmin.mockResolvedValueOnce(true);
  throttle.attempt.mockClear();
  expect(where(await post({}, { intent: 'totp-off', password: 'right' }))).toEqual([
    303,
    '/settings/security?error=admin.last&form=totp-off',
  ]);
  expect(core.lastUsableAdmin).toHaveBeenCalledWith(mine.userId);
  expect(throttle.attempt).not.toHaveBeenCalled();
  expect(core.turnOffTwoFactor).not.toHaveBeenCalled();
  // Core's refusals under its lock come back on the same form: the last admin after all, or the lock busy.
  core.turnOffTwoFactor.mockRejectedValueOnce(new Error('auth:admin.last'));
  expect(where(await post({}, { intent: 'totp-off', password: 'right' }))).toEqual([
    303,
    '/settings/security?error=admin.last&form=totp-off',
  ]);
  core.turnOffTwoFactor.mockRejectedValueOnce(new Error('auth:admin.busy'));
  expect(where(await post({}, { intent: 'totp-off', password: 'right' }))).toEqual([
    303,
    '/settings/security?error=admin.busy&form=totp-off',
  ]);
});

test('a password found right but refused under core’s admins lock is given back to the throttle', async () => {
  const refund = vi.fn(async () => {});
  throttle.attempt.mockResolvedValue({ allowed: true, refund });
  for (const code of ['admin.last', 'admin.busy']) {
    core.turnOffTwoFactor.mockRejectedValueOnce(new Error(`auth:${code}`));
    expect(where(await post({}, { intent: 'totp-off', password: 'right' }))).toEqual([
      303,
      `/settings/security?error=${code}&form=totp-off`,
    ]);
  }
  expect(refund).toHaveBeenCalledTimes(2);
  // A wrong password keeps its count.
  core.turnOffTwoFactor.mockRejectedValueOnce(new Error('auth:INVALID_PASSWORD'));
  await post({}, { intent: 'totp-off', password: 'wrong' });
  expect(refund).toHaveBeenCalledTimes(2);
});
