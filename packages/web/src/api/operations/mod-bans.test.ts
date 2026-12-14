import { BanInput } from '@peblish/schema/modlog';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

const core = vi.hoisted(() => ({ banAs: vi.fn(), unbanAs: vi.fn(), readCommunityBans: vi.fn() }));
vi.mock('@peblish/core/bans/service', () => ({ banAs: core.banAs, unbanAs: core.unbanAs }));
vi.mock('@peblish/core/moderation/community-bans', () => ({ readCommunityBans: core.readCommunityBans }));
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: async () => ({ origin: 'https://feddit.test', host: 'feddit.test' }) }));

const { operation: list } = await import('./mod-list-community-bans.ts');
const { operation: ban } = await import('./mod-ban-person.ts');
const { operation: unban } = await import('./mod-unban-person.ts');

const id = '019a0000-0000-7000-8000-0000000000f1';
const personId = '019a0000-0000-7000-8000-0000000000f3';
const modlogId = '019a0000-0000-7000-8000-0000000000f2';
const params = { id, personId };
const moderator = tokenCaller(['mod:read', 'mod:write']);
const person = (name: string, local: boolean) => ({
  id: personId,
  apId: `https://${local ? 'feddit.test' : 'lemmy.test'}/u/${name}`,
  kind: 'Person',
  name,
  displayName: null,
  local,
  handle: local ? name : `${name}@lemmy.test`,
});

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
  core.banAs.mockResolvedValue({ ok: true, modlogId });
  core.unbanAs.mockResolvedValue({ ok: true, modlogId });
});

test('the scopes: reading bans takes mod:read, banning and lifting take mod:write', () => {
  expect([list.scope, ban.scope, unban.scope]).toEqual(['mod:read', 'mod:write', 'mod:write']);
});

test('the list: bans in force with full handles, and a cursor from the last one shown', async () => {
  const at = '2026-12-01 10:00:00.123456+00';
  const row = (name: string, local: boolean) => ({
    person: person(name, local),
    reason: 'Spam',
    expiresAt: null,
    createdAt: '2026-12-01T10:00:00.123Z',
    bannedBy: person('mira', true),
    position: { at, actorId: personId },
  });
  core.readCommunityBans.mockResolvedValue({ ok: true, bans: [row('first', true), row('faraway', false)] });
  const answer = await callOperation(list, { caller: moderator, params: { id }, query: { limit: '1' } });
  expect(answer.status).toBe(200);
  const body = answer.body as { items: { person: { handle: string } }[]; nextCursor: string };
  expect(body.items.map((item) => item.person.handle)).toEqual(['first@feddit.test']);
  expect(core.readCommunityBans).toHaveBeenLastCalledWith(moderator.principal, id, { after: null, limit: 1 });
  await callOperation(list, { caller: moderator, params: { id }, query: { cursor: body.nextCursor } });
  expect(core.readCommunityBans).toHaveBeenLastCalledWith(moderator.principal, id, { after: { at, actorId: personId }, limit: 25 });

  core.readCommunityBans.mockResolvedValue({ ok: false, reason: 'mod.moderator_required' });
  expect((await callOperation(list, { caller: moderator, params: { id } })).status).toBe(403);
  expect((await callOperation(list, { caller: moderator, params: { id }, query: { cursor: 'bad' } })).status).toBe(422);
  // A cursor whose time is no real instant is refused before core is asked.
  const calls = core.readCommunityBans.mock.calls.length;
  const unreal = Buffer.from(JSON.stringify({ at: '2026-02-30 00:00:00+00', id: personId })).toString('base64url');
  const refused = await callOperation(list, { caller: moderator, params: { id }, query: { cursor: unreal } });
  expect([refused.status, refused.body]).toMatchObject([422, { errors: [{ path: 'query.cursor' }] }]);
  expect(core.readCommunityBans.mock.calls.length).toBe(calls);
});

test('a ban passes core an input it accepts; a lifted ban may say why', async () => {
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  const answer = await callOperation(ban, { caller: moderator, params, body: { reason: 'Spam', expiresAt, removeContent: true } });
  expect(answer).toMatchObject({ status: 200, body: { modlogId } });
  const input = core.banAs.mock.lastCall?.[2];
  expect(input).toEqual({ reason: 'Spam', expiresAt, removeContent: true });
  expect(BanInput.allows(input)).toBe(true);
  expect(core.banAs).toHaveBeenLastCalledWith(moderator.principal, { communityId: id, targetActorId: personId }, input);
  expect((await callOperation(unban, { caller: moderator, params, body: { reason: 'Appeal' } })).body).toEqual({ modlogId });

  core.banAs.mockResolvedValueOnce({ ok: false, reason: 'mod.moderator_required' });
  expect((await callOperation(ban, { caller: moderator, params, body: { reason: 'Spam' } })).status).toBe(403);
});

test('an end that has passed, is too near, or is no real time is a 422 on body.expiresAt, never a call to core', async () => {
  for (const expiresAt of [
    '2020-01-01T00:00:00Z',
    new Date(Date.now() + 1000).toISOString(),
    '2027-02-30T00:00:00Z',
    '2027-13-01T00:00:00Z',
  ]) {
    const answer = await callOperation(ban, { caller: moderator, params, body: { reason: 'Spam', expiresAt } });
    expect([answer.status, (answer.body as { errors: { path: string }[] }).errors[0]?.path]).toEqual([422, 'body.expiresAt']);
  }
  expect((await callOperation(ban, { caller: moderator, params, body: { expiresAt: null } })).status).toBe(422);
  expect(core.banAs).not.toHaveBeenCalled();
});
