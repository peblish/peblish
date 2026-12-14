import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// POST /resolve, with core's checks, the budget and the resolver stubbed: the steps run in the
// website's order (routes/resolve/-resolve.ts) and a refused step stops the rest.

const calls: string[] = [];
const core = vi.hoisted(() => ({
  resolverOf: vi.fn(),
  hostBlocked: vi.fn(),
  findHeld: vi.fn(),
  pointsHere: vi.fn(),
  readSetting: vi.fn(),
  attempt: vi.fn(),
  resolveLookup: vi.fn(),
  ageGated: vi.fn(),
  heldHostBlocked: vi.fn(),
}));
const step =
  <T>(name: string, fn: () => Promise<T>) =>
  (...args: unknown[]) => (calls.push(name), (fn as (...a: unknown[]) => Promise<T>)(...args));
vi.mock('@peblish/core/resolve/who', () => ({ resolverOf: step('who', () => core.resolverOf()) }));
vi.mock('@peblish/core/resolve/blocked', () => ({ hostBlocked: step('blocked', () => core.hostBlocked()) }));
vi.mock('@peblish/core/resolve/local', () => ({
  findHeld: step('held', () => core.findHeld()),
  pointsHere: step('here', () => core.pointsHere()),
  ageGated: step('gated', () => core.ageGated()),
  heldHostBlocked: step('host blocked', () => core.heldHostBlocked()),
}));
vi.mock('@peblish/core/settings/read', () => ({ readSetting: step('enabled', () => core.readSetting()) }));
vi.mock('@peblish/core/identity/throttle', () => ({
  attempt: step('count', () => core.attempt()),
  budgets: { resolve: { id: { max: 10, seconds: 3600 } } },
}));
vi.mock('@peblish/federation/resolve/web', () => ({ resolveLookup: step('resolve', () => core.resolveLookup()) }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);

const { operation: resolve } = await import('./resolve-address.ts');
const { postId, remotePerson, tea } = await import('./_read-testing.ts');
const caller = tokenCaller(['read']);
const ask = (q: string) => callOperation(resolve, { caller, body: { q } });

beforeEach(() => {
  calls.length = 0;
  core.resolverOf.mockResolvedValue({ ok: true, actorId: caller.principal.actorId, declared: true });
  core.hostBlocked.mockResolvedValue(false);
  core.findHeld.mockResolvedValue(null);
  core.pointsHere.mockResolvedValue(false);
  core.readSetting.mockResolvedValue(true);
  core.attempt.mockResolvedValue({ allowed: true });
  core.resolveLookup.mockResolvedValue({ ok: true, found: { kind: 'person', actor: remotePerson } });
  core.ageGated.mockResolvedValue(false);
  core.heldHostBlocked.mockResolvedValue(false);
});

test('takes the read scope; what is found is a reference in the read shapes, after the budget is spent', async () => {
  expect(resolve.scope).toBe('read');
  expect(await ask('@oak@lemmy.example')).toMatchObject({
    status: 200,
    body: { kind: 'person', person: { id: remotePerson.id, handle: 'oak@lemmy.example', displayName: 'Oak', local: false } },
  });
  expect(calls).toEqual(['who', 'blocked', 'held', 'here', 'enabled', 'count', 'resolve', 'host blocked']);
});

test('what is already held answers with no count and no fetch, even while paused', async () => {
  core.findHeld.mockResolvedValue({ kind: 'community', actor: tea });
  core.readSetting.mockResolvedValue(false);
  expect((await ask('!tea@feddit.test')).body).toEqual({
    kind: 'community',
    community: { id: tea.id, handle: 'tea@feddit.test', title: 'Tea', local: true },
  });
  expect(calls).toEqual(['who', 'blocked', 'held', 'host blocked']);
});

test('an unverified email is refused first; text that is no lookup is a 422 on body.q', async () => {
  core.resolverOf.mockResolvedValue({ ok: false, reason: 'auth.email_unverified' });
  expect(await ask('@oak@lemmy.example')).toMatchObject({ status: 403, body: { code: 'auth.email_unverified' } });
  expect(calls).toEqual(['who']);
  core.resolverOf.mockResolvedValue({ ok: true, actorId: caller.principal.actorId, declared: true });
  expect(await ask('not a lookup')).toMatchObject({ status: 422, body: { errors: [{ path: 'body.q' }] } });
  expect((await callOperation(resolve, { caller, body: { q: '' } })).status).toBe(422);
});

test('each step stops the rest: a blocked host, an own address, the pause, the budget', async () => {
  core.hostBlocked.mockResolvedValueOnce(true);
  expect(await ask('!tea@lemmy.example')).toMatchObject({ status: 403, body: { code: 'instance.blocked' } });
  core.pointsHere.mockResolvedValueOnce(true);
  expect((await ask('https://feddit.test/c/nothing')).status).toBe(404);
  core.readSetting.mockResolvedValueOnce(false);
  expect(await ask('!tea@lemmy.example')).toMatchObject({ status: 503, body: { code: 'resolve.paused' } });
  core.attempt.mockResolvedValueOnce({ allowed: false });
  const limited = await ask('!tea@lemmy.example');
  expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '3600']);
  expect(core.resolveLookup).not.toHaveBeenCalled();
});

test("age-gated content is not there for an account without the declaration; the resolver's codes are passed on", async () => {
  core.resolverOf.mockResolvedValue({ ok: true, actorId: caller.principal.actorId, declared: false });
  core.findHeld.mockResolvedValue({ kind: 'post', postId });
  core.ageGated.mockResolvedValue(true);
  expect((await ask('https://lemmy.example/post/7')).status).toBe(404);
  core.findHeld.mockResolvedValue(null);
  core.resolveLookup.mockResolvedValue({ ok: false, error: 'content.nsfw_rejected' });
  expect(await ask('https://lemmy.example/post/7')).toMatchObject({ status: 404, body: { code: 'target.not_found' } });
  core.resolveLookup.mockResolvedValue({ ok: false, error: 'peer.unreachable' });
  expect(await ask('https://lemmy.example/post/7')).toMatchObject({ status: 503, body: { code: 'peer.unreachable' } });
  core.resolveLookup.mockResolvedValue({ ok: false, error: 'generic' });
  expect(await ask('https://lemmy.example/post/7')).toMatchObject({ body: { code: 'resolve.failed' } });
  core.resolveLookup.mockResolvedValue({ ok: false, error: 'input.invalid' });
  expect(await ask('https://lemmy.example/post/7')).toMatchObject({ status: 422, body: { errors: [{ path: 'body.q' }] } });
});
