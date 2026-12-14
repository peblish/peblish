import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// The Google form's post: what reaches core, and where each answer sends the browser. A refused
// save goes back with the fields to mark and what was typed, never the secret. The session and
// core are stubbed (core's google-config.test.ts covers the checks themselves).

const origin = 'https://feddit.test';
const secret = 'GOCSPX-never-in-an-address';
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
const core = vi.hoisted(() => ({ changeGoogleAs: vi.fn(), googleAdmin: vi.fn() }));
vi.mock('@peblish/core/identity/google-config', () => core);
vi.mock('../../../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../../../server/auth.ts')>();
  return { ...real, formSession: async (request: Request) => real.withSession(request, admin) };
});
const { Route } = await import('./index.tsx');

beforeEach(() => core.changeGoogleAs.mockReset());

type Handler = (context: { request: Request }) => Promise<Response>;
async function post(fields: Record<string, string>): Promise<string | null> {
  const handlers = Route.options.server?.handlers;
  const handler = typeof handlers === 'object' && handlers && 'POST' in handlers ? handlers.POST : undefined;
  if (typeof handler !== 'function') throw new Error('the page has no POST handler');
  const headers = new Headers({ host: 'feddit.test', origin });
  const response = await (handler as Handler)({
    request: new Request(`${origin}/admin/sign-in/google`, { method: 'POST', headers, body: new URLSearchParams(fields) }),
  });
  return response.headers.get('location');
}

test('a save reaches core with the switch read as on or off; a refusal goes back with the typed ID, never the secret', async () => {
  core.changeGoogleAs.mockResolvedValueOnce({ ok: true, changed: true });
  expect(await post({ intent: 'save', clientId: '1-a.apps.googleusercontent.com', secret, enabled: 'on' })).toBe(
    '/admin/sign-in/google?saved=1',
  );
  expect(core.changeGoogleAs).toHaveBeenLastCalledWith(expect.objectContaining({ actorId: admin.view.actorId }), {
    kind: 'save',
    clientId: '1-a.apps.googleusercontent.com',
    secret,
    enabled: true,
  });

  core.changeGoogleAs.mockResolvedValueOnce({ ok: false, reason: 'settings.invalid', fields: ['clientId', 'secret'] });
  const refused = await post({ intent: 'save', clientId: 'feddit-login', secret });
  expect(refused).toBe('/admin/sign-in/google?error=settings.invalid&fields=clientId+secret&clientId=feddit-login&enabled=off');
  expect(refused).not.toContain(secret);
  expect(core.changeGoogleAs).toHaveBeenLastCalledWith(expect.anything(), {
    kind: 'save',
    clientId: 'feddit-login',
    secret,
    enabled: false,
  });
});

test('removing goes back to the tab; a refusal says why on the page', async () => {
  core.changeGoogleAs.mockResolvedValueOnce({ ok: true, changed: true });
  expect(await post({ intent: 'remove' })).toBe('/admin/sign-in?removed=1');
  expect(core.changeGoogleAs).toHaveBeenLastCalledWith(expect.anything(), { kind: 'remove' });
  core.changeGoogleAs.mockResolvedValueOnce({ ok: false, reason: 'admin.two_factor_required', fields: [] });
  expect(await post({ intent: 'remove' })).toBe('/admin/sign-in/google?error=admin.two_factor_required');
});
