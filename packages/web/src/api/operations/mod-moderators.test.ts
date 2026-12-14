import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

const core = vi.hoisted(() => ({ setModeratorAs: vi.fn() }));
vi.mock('@peblish/core/communities/moderators', () => core);

const { operation: add } = await import('./mod-add-moderator.ts');
const { operation: remove } = await import('./mod-remove-moderator.ts');

const params = { id: '019a0000-0000-7000-8000-0000000000f1', personId: '019a0000-0000-7000-8000-0000000000f3' };
const modlogId = '019a0000-0000-7000-8000-0000000000f2';
const owner = tokenCaller(['mod:write']);

beforeEach(() => core.setModeratorAs.mockReset().mockResolvedValue({ ok: true, modlogId }));

test('an owner appoints a moderator and removes one; both take mod:write', async () => {
  expect([add.scope, remove.scope]).toEqual(['mod:write', 'mod:write']);
  expect(await callOperation(add, { caller: owner, params, body: {} })).toMatchObject({ status: 200, body: { modlogId } });
  expect(core.setModeratorAs).toHaveBeenLastCalledWith(
    owner.principal,
    { communityId: params.id, actorId: params.personId, role: 'moderator' },
    { reason: null },
  );
  expect(await callOperation(remove, { caller: owner, params, body: { reason: 'Stepped down' } })).toMatchObject({ status: 200 });
  expect(core.setModeratorAs).toHaveBeenLastCalledWith(
    owner.principal,
    { communityId: params.id, actorId: params.personId, role: null },
    { reason: 'Stepped down' },
  );
});

test("a refusal answers core's reason with its status; a role cannot be asked for", async () => {
  core.setModeratorAs.mockResolvedValueOnce({ ok: false, reason: 'community.owner_required' });
  const refused = await callOperation(add, { caller: owner, params, body: {} });
  expect([refused.status, (refused.body as { code: string }).code]).toEqual([403, 'community.owner_required']);
  expect((await callOperation(add, { caller: owner, params, body: { role: 'owner' } })).status).toBe(422);
  core.setModeratorAs.mockResolvedValueOnce({ ok: false, reason: 'community.owner_change_unavailable' });
  const owners = await callOperation(remove, { caller: owner, params, body: {} });
  expect([owners.status, (owners.body as { code: string }).code]).toEqual([403, 'community.owner_change_unavailable']);
});
