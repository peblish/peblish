import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// The media tab's posts: a note or a reason the database cannot store (a NUL) is refused before
// core is asked, so nothing is written. The session and the core calls are stubbed.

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
const core = vi.hoisted(() => ({
  confirmQuarantined: vi.fn(),
  releaseQuarantined: vi.fn(),
  holdQuarantined: vi.fn(),
  addToBlocklist: vi.fn(),
}));
vi.mock('@peblish/core/mediascan/review', () => core);
vi.mock('@peblish/core/mediascan/list', async (original) => ({
  ...(await original<typeof import('@peblish/core/mediascan/list')>()),
  addToBlocklist: core.addToBlocklist,
}));
vi.mock('@peblish/core/identity/flash', () => ({ putFlash: async () => {}, takeFlash: async () => null }));
vi.mock('../../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../../server/auth.ts')>();
  return { ...real, formSession: async (request: Request) => real.withSession(request, admin) };
});
const { Route } = await import('./index.tsx');

beforeEach(() => {
  for (const action of Object.values(core))
    action.mockReset().mockResolvedValue({ ok: true, removedPosts: 0, refusedPosts: 0, quarantined: 0 });
});

type Handler = (context: { request: Request }) => Promise<Response>;
function post(fields: Record<string, string>): Promise<Response> {
  const handlers = Route.options.server?.handlers;
  const handler = typeof handlers === 'object' && handlers && 'POST' in handlers ? handlers.POST : undefined;
  if (typeof handler !== 'function') throw new Error('the page has no POST handler');
  const headers = new Headers({ host: 'feddit.test', origin });
  return (handler as Handler)({
    request: new Request(`${origin}/admin/media`, { method: 'POST', headers, body: new URLSearchParams(fields) }),
  });
}
const item = '019a0000-0000-7000-8000-0000000000c8';
const forms = (text: string): Record<string, string>[] => [
  { intent: 'confirm', item, note: text },
  { intent: 'release', item, note: text },
  { intent: 'hold', item, authority: 'afp', reference: text, until: '2099-01-01' },
  { intent: 'add-hash', value: 'a'.repeat(64), category: 'spam', reason: text },
];

test('a note, a hold reference or a reason with a NUL is refused as form.invalid and core is never asked; plain text goes through', async () => {
  for (const fields of forms('False\u0000match')) expect((await post(fields)).headers.get('location')).toContain('error=form.invalid');
  for (const action of Object.values(core)) expect(action).not.toHaveBeenCalled();
  for (const fields of forms('False match')) await post(fields);
  expect(Object.values(core).map((action) => action.mock.calls.length)).toEqual([1, 1, 1, 1]);
});
