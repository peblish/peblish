import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// Sidebar pins, with core stubbed.

const core = vi.hoisted(() => ({ pinnedCommunities: vi.fn(), pinCommunityAs: vi.fn(), unpinCommunityAs: vi.fn(), movePinAs: vi.fn() }));
vi.mock('@peblish/core/pins/list', () => ({ pinnedCommunities: core.pinnedCommunities }));
vi.mock('@peblish/core/pins/pins', () => ({
  pinCommunityAs: core.pinCommunityAs,
  unpinCommunityAs: core.unpinCommunityAs,
  movePinAs: core.movePinAs,
}));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);

const list = (await import('./account-list-pins.ts')).operation;
const pin = (await import('./account-pin-community.ts')).operation;
const unpin = (await import('./account-unpin-community.ts')).operation;
const move = (await import('./account-move-pin.ts')).operation;
const { tea } = await import('./_read-testing.ts');
const reader = tokenCaller(['account:read']);
const writer = tokenCaller(['account:write']);
const other = { ...tea, id: '019a0000-0000-7000-8000-0000000000d2', name: 'coffee', displayName: null, handle: 'coffee' };

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
});

test('the scopes', () => {
  expect([list.scope, pin.scope, unpin.scope, move.scope]).toEqual(['account:read', 'account:write', 'account:write', 'account:write']);
});

test('the pins in order, a page at a time', async () => {
  core.pinnedCommunities.mockResolvedValue([
    { community: tea, position: 0 },
    { community: other, position: 1 },
  ]);
  const first = (await callOperation(list, { caller: reader, query: { limit: '1' } })).body as { items: unknown[]; nextCursor: string };
  expect(first.items).toEqual([{ community: { id: tea.id, handle: 'tea@feddit.test', title: 'Tea', local: true }, position: 0 }]);
  const second = (await callOperation(list, { caller: reader, query: { cursor: first.nextCursor } })).body;
  expect(second).toEqual({ items: [{ community: expect.objectContaining({ title: 'coffee' }), position: 1 }], nextCursor: null });
  expect(core.pinnedCommunities).toHaveBeenCalledWith(reader.principal.actorId);
});

test("pin, unpin and a move; core's refusal (not followed) is passed on, a direction that is none a 422", async () => {
  core.pinCommunityAs.mockResolvedValue({ ok: true, position: 2 });
  core.unpinCommunityAs.mockResolvedValue({ ok: true, pinned: false });
  core.movePinAs.mockResolvedValue({ ok: true, position: 0, order: [other.id, tea.id] });
  expect((await callOperation(pin, { caller: writer, params: { id: tea.id } })).status).toBe(204);
  expect(core.pinCommunityAs).toHaveBeenCalledWith(writer.principal, { communityId: tea.id });
  expect((await callOperation(unpin, { caller: writer, params: { id: tea.id } })).status).toBe(204);
  expect((await callOperation(move, { caller: writer, params: { id: other.id }, body: { direction: 'up' } })).body).toEqual({
    position: 0,
    order: [other.id, tea.id],
  });
  expect(core.movePinAs).toHaveBeenCalledWith(writer.principal, { communityId: other.id, direction: 'up' });
  core.pinCommunityAs.mockResolvedValue({ ok: false, reason: 'pin.not_followed' });
  expect(await callOperation(pin, { caller: writer, params: { id: tea.id } })).toMatchObject({
    status: 409,
    body: { code: 'pin.not_followed' },
  });
  expect((await callOperation(move, { caller: writer, params: { id: tea.id }, body: { direction: 'top' } })).status).toBe(422);
});
