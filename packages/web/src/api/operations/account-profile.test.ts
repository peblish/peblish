import { expect, test, vi } from 'vitest';
import { apiOperations } from '../../registry/api-operations.gen.ts';
import { callOperation, tokenCaller } from '../testing.ts';

// The account itself: its summary and its profile edit, and the rule every account operation
// keeps: the account acted on is the token's, never one the request names.

const core = vi.hoisted(() => ({ readOwnAccount: vi.fn(), updateProfileAs: vi.fn() }));
vi.mock('@peblish/core/profiles/own', () => ({ readOwnAccount: core.readOwnAccount }));
vi.mock('@peblish/core/profiles/update', () => ({ updateProfileAs: core.updateProfileAs }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);

const { operation: summary } = await import('./account-get.ts');
const { operation: edit } = await import('./account-update-profile.ts');
const { mira } = await import('./_read-testing.ts');
const reader = tokenCaller(['account:read']);
const writer = tokenCaller(['account:write']);

test('the summary takes account:read and shows the account, never its email address or how it signs in', async () => {
  expect([summary.scope, edit.scope]).toEqual(['account:read', 'account:write']);
  core.readOwnAccount.mockResolvedValue({
    ok: true,
    actor: { ...mira, displayName: 'Mira' },
    bio: 'Tea and **maps**.',
    joinedAt: '2026-01-02T03:04:05.000Z',
    emailVerified: true,
    ageDeclared: false,
  });
  const { status, body } = await callOperation(summary, { caller: reader });
  expect(status).toBe(200);
  expect(body).toEqual({
    id: mira.id,
    handle: 'mira@feddit.test',
    displayName: 'Mira',
    bio: 'Tea and **maps**.',
    joinedAt: '2026-01-02T03:04:05.000Z',
    emailVerified: true,
    ageDeclared: false,
  });
  expect(core.readOwnAccount).toHaveBeenCalledWith(reader.principal);
});

test("a profile edit is the caller's own; core's refusal of a field is a 422, a key the edit does not take one before core", async () => {
  core.updateProfileAs.mockResolvedValue({ ok: true, changed: true });
  const done = await callOperation(edit, { caller: writer, body: { bio: 'New bio', displayName: null } });
  expect(done.status).toBe(204);
  expect(core.updateProfileAs).toHaveBeenLastCalledWith(writer.principal, writer.principal.actorId, { bio: 'New bio', displayName: null });

  core.updateProfileAs.mockResolvedValueOnce({ ok: false, reason: 'profile.invalid' });
  expect((await callOperation(edit, { caller: writer, body: { displayName: 'x'.repeat(150) } })).status).toBe(422);
  const calls = core.updateProfileAs.mock.calls.length;
  for (const body of [{ actorId: mira.id, bio: 'Elsewhere' }, { bio: 'x'.repeat(20_001) }, { avatar: 'https://images.example/a.png' }]) {
    expect((await callOperation(edit, { caller: writer, body })).status).toBe(422);
  }
  expect(core.updateProfileAs.mock.calls.length).toBe(calls);
});

test('no account operation takes an account: its path, query and body name only the thing acted on', () => {
  const account = apiOperations.filter((operation) => operation.path.startsWith('/account'));
  expect(account.length).toBeGreaterThan(20);
  const named = /account|actor|user|owner|recipient|blocker|follower/i;
  for (const operation of account) {
    const { params, query, body } = operation.schemas();
    const keys = [params, query, body].flatMap((schema) => Object.keys((schema as { properties?: object } | undefined)?.properties ?? {}));
    expect(
      keys.filter((key) => named.test(key)),
      `${operation.method} ${operation.path}`,
    ).toEqual([]);
    expect(operation.scope.startsWith('account:'), `${operation.method} ${operation.path}`).toBe(true);
  }
});
