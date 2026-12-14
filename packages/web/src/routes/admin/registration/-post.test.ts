import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// The invite form's post: a label the database cannot store (a NUL) is refused before core is
// asked, so no invite row is written. The session and the core calls are stubbed.

const origin = 'https://feddit.test';
const admin: CurrentSession = vi.hoisted(() => ({
  view: {
    userId: '019a0000-0000-7000-8000-0000000000a1',
    actorId: '019a0000-0000-7000-8000-0000000000a2',
    name: 'mira',
    displayName: null,
    siteRole: 'admin',
    emailVerified: true,
    twoFactorEnabled: true,
    ageDeclaredAt: null,
  },
  sessionId: '019a0000-0000-7000-8000-0000000000a3',
  email: 'mira@example.test',
  role: 'admin',
  sessionCreatedAt: new Date(),
  setCookies: [],
}));
const core = vi.hoisted(() => ({ createInviteAs: vi.fn(), revokeInviteAs: vi.fn(), listInvites: vi.fn(), lookupInvite: vi.fn() }));
vi.mock('@peblish/core/registration/invites', () => core);
vi.mock('@peblish/core/identity/handles', () => ({ findLocalPerson: async () => ({ id: '019a0000-0000-7000-8000-0000000000a2' }) }));
vi.mock('@peblish/core/identity/flash', () => ({ putFlash: async () => {}, takeFlash: async () => null }));
vi.mock('../../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../../server/auth.ts')>();
  return { ...real, formSession: async (request: Request) => real.withSession(request, admin) };
});
const { Route } = await import('./index.tsx');

beforeEach(() => core.createInviteAs.mockReset().mockResolvedValue({ ok: true, id: '019a0000-0000-7000-8000-0000000000c6', code: 'c' }));

type Handler = (context: { request: Request }) => Promise<Response>;
function post(fields: Record<string, string>): Promise<Response> {
  const handlers = Route.options.server?.handlers;
  const handler = typeof handlers === 'object' && handlers && 'POST' in handlers ? handlers.POST : undefined;
  if (typeof handler !== 'function') throw new Error('the page has no POST handler');
  const headers = new Headers({ host: 'feddit.test', origin });
  return (handler as Handler)({
    request: new Request(`${origin}/admin/registration`, { method: 'POST', headers, body: new URLSearchParams(fields) }),
  });
}
const invite = (label: string) => ({ intent: 'create', label, referrer: '', maxUses: '1', expires: 'never' });

test('a label with a NUL is refused as form.invalid and no invite is created; a plain one is', async () => {
  const refused = await post(invite('Founding\u0000group'));
  expect(refused.headers.get('location')).toContain('error=form.invalid');
  expect(core.createInviteAs).not.toHaveBeenCalled();
  await post(invite('Founding group'));
  expect(core.createInviteAs).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ label: 'Founding group' }));
});
