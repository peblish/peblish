import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// The Account tab's POST handler: deleting the account. confirmAction is its only gate (core's
// deletion has none of its own): the password for an account with one, the emailed delete code
// for one without. Send a code mails that code. Core is stubbed.

const mine = { userId: '019a0000-0000-7000-8000-0000000000a1', actorId: '019a0000-0000-7000-8000-0000000000a2' };
const current = '019a0000-0000-7000-8000-0000000000a3';

const core = vi.hoisted(() => ({
  confirmAction: vi.fn(),
  requestActionCode: vi.fn(),
  deleteAccountAs: vi.fn(),
  lastUsableAdmin: vi.fn(),
}));
vi.mock('@peblish/core/identity/action-code', () => ({
  confirmAction: core.confirmAction,
  requestActionCode: core.requestActionCode,
  hasPassword: async () => false,
}));
vi.mock('@peblish/core/identity/delete', () => ({ deleteAccountAs: core.deleteAccountAs }));
vi.mock('@peblish/core/identity/last-admin', () => ({ lastUsableAdmin: core.lastUsableAdmin }));
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: async () => ({ host: 'disc.test' }) }));
const signedIn = vi.hoisted(() => ({ session: null as CurrentSession | null }));
vi.mock('../../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../../server/auth.ts')>();
  return {
    ...real,
    formSession: async (request: Request) => real.withSession(request, signedIn.session),
    clientIp: () => '203.0.113.9',
    signedOutCookies: async () => ['session=; Max-Age=0'],
  };
});
const { Route } = await import('./index.tsx');

const handlers = Route.options.server?.handlers;
const handlePost = typeof handlers === 'object' && handlers && 'POST' in handlers ? handlers.POST : undefined;
if (typeof handlePost !== 'function') throw new Error('the account route has no POST handler');
const handle = handlePost;

beforeEach(() => {
  signedIn.session = {
    view: { ...mine, name: 'mira', displayName: null, siteRole: 'user', emailVerified: true, twoFactorEnabled: false, ageDeclaredAt: null },
    sessionId: current,
    email: 'mira@example.test',
    role: 'user',
    sessionCreatedAt: new Date(),
    setCookies: [],
  };
  core.confirmAction.mockReset().mockResolvedValue({ ok: true });
  core.requestActionCode.mockReset().mockResolvedValue({ ok: true, email: 'mira@example.test' });
  core.deleteAccountAs.mockReset().mockResolvedValue({ ok: true });
  core.lastUsableAdmin.mockReset().mockResolvedValue(false);
});

async function post(body: Record<string, string>, origin = 'https://disc.test'): Promise<Response> {
  const headers = new Headers({ host: 'disc.test', origin });
  const request = new Request('https://disc.test/settings/account', { method: 'POST', headers, body: new URLSearchParams(body) });
  // Only `request` is read; the router's other context fields do not matter here.
  const answer = await handle({ request } as Parameters<typeof handle>[0]);
  if (!(answer instanceof Response)) throw new Error('the handler did not answer with a Response');
  return answer;
}
const where = (response: Response) => [response.status, response.headers.get('location')];
const asked = { userId: mine.userId, sessionId: current, action: 'delete', ip: '203.0.113.9' };

test('a member with a password deletes with it; a refused one deletes nothing', async () => {
  core.confirmAction.mockResolvedValueOnce({ ok: false, reason: 'password.wrong' });
  expect(where(await post({ intent: 'delete', confirm: 'mira', password: 'wrong' }))).toEqual([
    303,
    '/settings/account?error=password.wrong',
  ]);
  expect(core.deleteAccountAs).not.toHaveBeenCalled();
  const answer = await post({ intent: 'delete', confirm: 'mira', password: 'right' });
  expect(where(answer)).toEqual([303, '/']);
  expect(answer.headers.getSetCookie()).toEqual(['session=; Max-Age=0']);
  expect(core.confirmAction.mock.calls.map(([request]) => request)).toEqual([
    { ...asked, confirmation: { password: 'wrong' } },
    { ...asked, confirmation: { password: 'right' } },
  ]);
  expect(core.deleteAccountAs).toHaveBeenCalledTimes(1);
});

test('a member without a password deletes with the emailed code; a refused code deletes nothing', async () => {
  for (const reason of ['code.invalid', 'code.expired', 'rate.limited']) {
    core.confirmAction.mockResolvedValueOnce({ ok: false, reason });
    expect(where(await post({ intent: 'delete', confirm: 'mira', code: '000000' }))).toEqual([
      303,
      `/settings/account?error=${reason}&sent=delete`,
    ]);
  }
  expect(core.deleteAccountAs).not.toHaveBeenCalled();
  expect(where(await post({ intent: 'delete', confirm: 'mira', code: '123456' }))).toEqual([303, '/']);
  expect(core.confirmAction).toHaveBeenLastCalledWith({ ...asked, confirmation: { code: '123456' } });
  expect(core.deleteAccountAs).toHaveBeenCalledTimes(1);
});

test('a mistyped username is refused before the password or code is checked', async () => {
  expect(where(await post({ intent: 'delete', confirm: 'mir', code: '123456' }))).toEqual([
    303,
    '/settings/account?error=confirm.mismatch&sent=delete',
  ]);
  expect(where(await post({ intent: 'delete', confirm: 'mir', password: 'right' }))).toEqual([
    303,
    '/settings/account?error=confirm.mismatch',
  ]);
  expect(core.confirmAction).not.toHaveBeenCalled();
  expect(core.deleteAccountAs).not.toHaveBeenCalled();
});

test('Send a code mails the delete code for this session', async () => {
  expect(where(await post({ intent: 'send-code', for: 'delete' }))).toEqual([303, '/settings/account?sent=delete#delete']);
  expect(core.requestActionCode.mock.calls).toEqual([[asked]]);
  core.requestActionCode.mockResolvedValueOnce({ ok: false, reason: 'mail.failed' });
  expect(where(await post({ intent: 'send-code', for: 'delete' }))).toEqual([303, '/settings/account?error=mail.failed']);
  expect(core.confirmAction).not.toHaveBeenCalled();
  expect(core.deleteAccountAs).not.toHaveBeenCalled();
});

test('a post with neither the password nor a code, another action, or from another site, changes nothing', async () => {
  const bodies: Record<string, string>[] = [
    { intent: 'delete', confirm: 'mira' },
    { intent: 'send-code', for: 'two-factor-off' },
    { intent: 'erase', confirm: 'mira', password: 'right' },
  ];
  for (const body of bodies) expect(where(await post(body))).toEqual([303, '/settings/account?error=form.invalid']);
  expect((await post({ intent: 'delete', confirm: 'mira', password: 'right' }, 'https://evil.example')).status).toBe(403);
  signedIn.session = null;
  expect(where(await post({ intent: 'delete', confirm: 'mira', password: 'right' }))).toEqual([
    303,
    '/auth/sign-in?redirect=%2Fsettings%2Faccount',
  ]);
  expect(core.confirmAction).not.toHaveBeenCalled();
  expect(core.requestActionCode).not.toHaveBeenCalled();
  expect(core.deleteAccountAs).not.toHaveBeenCalled();
});

test('the last usable admin is refused before the password is spent, and core refuses too', async () => {
  core.lastUsableAdmin.mockResolvedValueOnce(true);
  expect(where(await post({ intent: 'delete', confirm: 'mira', password: 'right' }))).toEqual([303, '/settings/account?error=admin.last']);
  expect(core.lastUsableAdmin).toHaveBeenCalledWith(mine.userId);
  expect(core.confirmAction).not.toHaveBeenCalled();
  expect(core.deleteAccountAs).not.toHaveBeenCalled();
  // Another admin stepped down between the check and the delete: core's refusal under its lock says the same.
  core.deleteAccountAs.mockResolvedValueOnce({ ok: false, reason: 'admin.last' });
  expect(where(await post({ intent: 'delete', confirm: 'mira', password: 'right' }))).toEqual([303, '/settings/account?error=admin.last']);
});
