import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// Blocks of people, communities and instances, with core stubbed.

const core = vi.hoisted(() => ({
  blocksPage: vi.fn(),
  instanceBlocksPage: vi.fn(),
  addBlockAs: vi.fn(),
  removeBlockAs: vi.fn(),
  resolveBlockTarget: vi.fn(),
}));
vi.mock('@peblish/core/blocks/actions', () => core);
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);

const ops = {
  people: (await import('./account-list-blocked-people.ts')).operation,
  communities: (await import('./account-list-blocked-communities.ts')).operation,
  instances: (await import('./account-list-blocked-instances.ts')).operation,
  blockPerson: (await import('./account-block-person.ts')).operation,
  unblockPerson: (await import('./account-unblock-person.ts')).operation,
  blockCommunity: (await import('./account-block-community.ts')).operation,
  unblockCommunity: (await import('./account-unblock-community.ts')).operation,
  blockInstance: (await import('./account-block-instance.ts')).operation,
  unblockInstance: (await import('./account-unblock-instance.ts')).operation,
};
const { remotePerson, tea } = await import('./_read-testing.ts');
const reader = tokenCaller(['account:read']);
const writer = tokenCaller(['account:write']);
const at = '2026-12-01 10:00:00.123456+00';
const instanceId = '019a0000-0000-7000-8000-0000000000c9';

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
});

test('the lists take account:read, the blocks account:write', () => {
  const { people, communities, instances, ...writes } = ops;
  expect([people, communities, instances].every(({ scope }) => scope === 'account:read')).toBe(true);
  expect(Object.values(writes).every(({ scope }) => scope === 'account:write')).toBe(true);
});

test('each list in its own shape, paged by position', async () => {
  core.blocksPage.mockResolvedValue([
    { actor: remotePerson, blockedAt: '2026-12-01T10:00:00.123Z', position: { at, id: remotePerson.id } },
  ]);
  expect((await callOperation(ops.people, { caller: reader })).body).toEqual({
    items: [
      {
        person: { id: remotePerson.id, handle: 'oak@lemmy.example', displayName: 'Oak', local: false },
        blockedAt: '2026-12-01T10:00:00.123Z',
      },
    ],
    nextCursor: null,
  });
  expect(core.blocksPage).toHaveBeenLastCalledWith(reader.principal.actorId, 'person', { after: null, limit: 25 });
  core.blocksPage.mockResolvedValue([{ actor: tea, blockedAt: '2026-12-01T10:00:00.123Z', position: { at, id: tea.id } }]);
  expect((await callOperation(ops.communities, { caller: reader })).body).toMatchObject({
    items: [{ community: { handle: 'tea@feddit.test' } }],
  });
  core.instanceBlocksPage.mockResolvedValue([
    {
      id: instanceId,
      domain: 'lemmy.example',
      blockedAt: '2026-12-01T10:00:00.123Z',
      people: 3,
      communities: 1,
      position: { at, id: instanceId },
    },
  ]);
  expect((await callOperation(ops.instances, { caller: reader })).body).toEqual({
    items: [{ host: 'lemmy.example', blockedAt: '2026-12-01T10:00:00.123Z', people: 3, communities: 1 }],
    nextCursor: null,
  });
});

test("blocking a person or community by id; core's refusal (a protected person) is passed on", async () => {
  core.addBlockAs.mockResolvedValue({ ok: true, created: true, unfollowed: 0 });
  core.removeBlockAs.mockResolvedValue({ ok: true, removed: true });
  expect((await callOperation(ops.blockPerson, { caller: writer, params: { id: remotePerson.id } })).status).toBe(204);
  expect(core.addBlockAs).toHaveBeenLastCalledWith(writer.principal, { kind: 'person', actorId: remotePerson.id });
  expect((await callOperation(ops.unblockCommunity, { caller: writer, params: { id: tea.id } })).status).toBe(204);
  expect(core.removeBlockAs).toHaveBeenLastCalledWith(writer.principal, { kind: 'community', actorId: tea.id });
  core.addBlockAs.mockResolvedValue({ ok: false, reason: 'target.protected' });
  expect((await callOperation(ops.blockPerson, { caller: writer, params: { id: remotePerson.id } })).status).toBe(403);
});

test('an instance by its host; a host not held here is not found, one that is no host a 422', async () => {
  core.resolveBlockTarget.mockResolvedValue({ ok: true, target: { kind: 'instance', instanceId }, label: 'lemmy.example' });
  core.addBlockAs.mockResolvedValue({ ok: true, created: true, unfollowed: 2 });
  expect((await callOperation(ops.blockInstance, { caller: writer, params: { host: 'lemmy.example' } })).status).toBe(204);
  expect(core.addBlockAs).toHaveBeenLastCalledWith(writer.principal, { kind: 'instance', instanceId });
  core.resolveBlockTarget.mockResolvedValue({ ok: false, reason: 'handle.not_found' });
  expect((await callOperation(ops.unblockInstance, { caller: writer, params: { host: 'nowhere.example' } })).status).toBe(404);
  expect((await callOperation(ops.blockInstance, { caller: writer, params: { host: 'Not A Host' } })).status).toBe(422);
  expect(core.removeBlockAs).not.toHaveBeenCalled();
});
