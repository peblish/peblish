import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

const core = vi.hoisted(() => ({ readModeratorModlog: vi.fn() }));
vi.mock('@peblish/core/modlog/moderator', () => core);
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: async () => ({ origin: 'https://feddit.test', host: 'feddit.test' }) }));

const { encodeCursor } = await import('@peblish/core/modlog/filters');
const { operation } = await import('./mod-list-modlog.ts');

const id = '019a0000-0000-7000-8000-0000000000f1';
const label = (handle: string, local = true) => ({ id, handle, local, host: local ? 'feddit.test' : 'lemmy.test' });
const line = {
  entry: {
    id,
    action: 'mod.ban',
    createdAt: '2026-12-01T10:00:00.000Z',
    public: false,
    reason: 'Spam',
    details: { public: false, expiresAt: null, removeContent: true, removedPosts: 2, removedComments: 0 },
  },
  relayed: false,
  staff: true,
  moderator: label('mira'),
  community: label('technik'),
  target: { kind: 'person', person: label('spammer@lemmy.test', false) },
};
const caller = tokenCaller(['mod:read']);

beforeEach(() => core.readModeratorModlog.mockReset());

test("the moderator's modlog: mod:read, private entries with full handles, a cursor core reads back", async () => {
  expect(operation.scope).toBe('mod:read');
  const next = encodeCursor('2026-12-01 10:00:00.123456+00', id);
  core.readModeratorModlog.mockResolvedValue({ ok: true, lines: [line], next });
  const answer = await callOperation(operation, { caller, query: { group: 'bans', communityId: id, limit: '1' } });
  expect(answer.status).toBe(200);
  const body = answer.body as { items: Record<string, unknown>[]; nextCursor: string };
  expect(body.items[0]).toMatchObject({
    public: false,
    moderator: { handle: 'mira@feddit.test' },
    target: { kind: 'person', person: { handle: 'spammer@lemmy.test', local: false } },
    expiresAt: null,
    removedPosts: 2,
  });
  expect(core.readModeratorModlog).toHaveBeenLastCalledWith(caller.principal, {
    limit: 1,
    communityId: id,
    actions: ['mod.ban', 'mod.unban', 'mod.site_ban', 'mod.site_unban'],
  });
  await callOperation(operation, { caller, query: { cursor: body.nextCursor } });
  expect(core.readModeratorModlog).toHaveBeenLastCalledWith(caller.principal, { limit: 25, cursor: next });
});

test("someone who moderates nothing is refused with core's reason; a bad cursor or group is a 422", async () => {
  core.readModeratorModlog.mockResolvedValue({ ok: false, reason: 'mod.moderator_required' });
  expect((await callOperation(operation, { caller })).status).toBe(403);
  expect((await callOperation(operation, { caller, query: { cursor: 'eyJ4IjoxfQ' } })).status).toBe(422);
  const unreal = Buffer.from(JSON.stringify({ at: '2026-12-01 99:00:00+00', id })).toString('base64url');
  expect((await callOperation(operation, { caller, query: { cursor: unreal } })).status).toBe(422);
  expect((await callOperation(operation, { caller, query: { group: 'site' } })).status).toBe(422);
});
