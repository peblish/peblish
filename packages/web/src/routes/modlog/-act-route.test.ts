import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// POST /modlog/act's lock and unlock: which core call each intent makes, with what, and how its answer comes back.
// Core is stubbed here; who may lock (a moderator or an admin, never a member, and only where this server hosts
// the community) is core's, tested in core/src/bans/service.test.ts.

const origin = 'https://feddit.test';
const postId = '019a0000-0000-7000-8000-0000000000c1';

const service = vi.hoisted(() => ({ lockAs: vi.fn(), unlockAs: vi.fn() }));
vi.mock('@peblish/core/bans/service', async (original) => ({ ...(await original<object>()), ...service }));
const signedIn = vi.hoisted(() => ({ session: null as CurrentSession | null }));
vi.mock('../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../server/auth.ts')>();
  return { ...real, formSession: async (request: Request) => real.withSession(request, signedIn.session) };
});
const { Route } = await import('./act.ts');

beforeEach(() => {
  signedIn.session = {
    view: {
      userId: '019a0000-0000-7000-8000-0000000000a1',
      actorId: '019a0000-0000-7000-8000-0000000000a2',
      name: 'mira',
      displayName: null,
      siteRole: 'user',
      emailVerified: true,
      twoFactorEnabled: false,
      ageDeclaredAt: null,
    },
    sessionId: '019a0000-0000-7000-8000-0000000000a3',
    email: 'mira@example.test',
    role: 'user',
    sessionCreatedAt: new Date(),
    setCookies: [],
  };
  for (const act of Object.values(service)) act.mockReset().mockResolvedValue({ ok: true, modlogId: 'x' });
});

type Handler = (context: { request: Request }) => Promise<Response>;
function post(fields: Record<string, string>, json = false): Promise<Response> {
  const handlers = Route.options.server?.handlers;
  const handler = typeof handlers === 'object' && handlers && 'POST' in handlers ? handlers.POST : undefined;
  if (typeof handler !== 'function') throw new Error('/modlog/act has no POST handler');
  const headers = new Headers({ host: 'feddit.test', origin });
  if (json) headers.set('accept', 'application/json');
  return (handler as Handler)({
    request: new Request(`${origin}/modlog/act`, { method: 'POST', headers, body: new URLSearchParams(fields) }),
  });
}
const back = `/post/${postId}`;

test('Lock and Unlock call core with the post, public and without a reason, and go back to the post', async () => {
  const locked = await post({ intent: 'lock', id: postId, public: 'on', back });
  expect([locked.status, locked.headers.get('location')]).toEqual([303, back]);
  expect(service.lockAs).toHaveBeenCalledWith(expect.objectContaining({ kind: 'local', actorId: signedIn.session!.view.actorId }), postId, {
    reason: null,
    public: true,
  });
  expect(await (await post({ intent: 'unlock', id: postId, public: 'on', back }, true)).json()).toEqual({ ok: true });
  expect(service.unlockAs).toHaveBeenCalledWith(expect.anything(), postId, { reason: null, public: true });
});

test("core's refusal comes back to the lock's panel, and a lock without its post or session is refused before core", async () => {
  service.lockAs.mockResolvedValue({ ok: false, reason: 'target.locked' });
  const refused = await post({ intent: 'lock', id: postId, public: 'on', back });
  expect(refused.headers.get('location')).toBe(`${back}?modError=target.locked&modFor=lock%3A${postId}`);
  expect(await (await post({ intent: 'lock', id: postId, back }, true)).json()).toEqual({ error: 'target.locked' });

  service.lockAs.mockClear();
  expect(await (await post({ intent: 'unlock', back }, true)).json()).toEqual({ error: 'form.invalid' });
  signedIn.session = null;
  expect(await (await post({ intent: 'lock', id: postId, back }, true)).json()).toEqual({ error: 'auth.required' });
  expect(service.lockAs).not.toHaveBeenCalled();
  expect(service.unlockAs).not.toHaveBeenCalled();
});
