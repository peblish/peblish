import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

const core = vi.hoisted(() => ({
  readQueue: vi.fn(),
  readReportGroup: vi.fn(),
  resolveReportsAs: vi.fn(),
  routeReportsAs: vi.fn(),
  removeFromReportAs: vi.fn(),
}));
vi.mock('@peblish/core/reports/read', () => ({ readQueue: core.readQueue, readReportGroup: core.readReportGroup }));
vi.mock('@peblish/core/reports/actions', () => ({
  resolveReportsAs: core.resolveReportsAs,
  routeReportsAs: core.routeReportsAs,
  removeFromReportAs: core.removeFromReportAs,
}));
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: async () => ({ origin: 'https://feddit.test', host: 'feddit.test' }) }));

const { operation: list } = await import('./mod-list-reports.ts');
const { operation: get } = await import('./mod-get-report.ts');
const { operation: resolve } = await import('./mod-resolve-report.ts');
const { operation: dismiss } = await import('./mod-dismiss-report.ts');
const { operation: escalate } = await import('./mod-escalate-report.ts');
const { operation: removeReported } = await import('./mod-remove-reported.ts');

const id = '019a0000-0000-7000-8000-0000000000f1';
const ref = (name: string, kind = 'Person') => ({
  id: '019a0000-0000-7000-8000-0000000000f4',
  apId: `https://feddit.test/u/${name}`,
  kind,
  name,
  displayName: null,
  local: true,
  handle: name,
});
const group = {
  key: `moderators.${id}`,
  target: { kind: 'post', id },
  audience: 'moderators',
  escalatedBy: null,
  subject: {
    kind: 'post',
    id,
    postId: id,
    apId: 'https://feddit.test/p/1',
    quote: 'Buy now',
    withheld: null,
    removed: false,
    deleted: false,
    author: ref('author'),
    community: ref('technik', 'Group'),
  },
  categories: ['spam'],
  count: 1,
  oldestAt: '2026-12-01T10:00:00.000Z',
  newestAt: '2026-12-01T10:00:00.000Z',
  reports: [
    { id, number: 7, category: 'spam', details: null, createdAt: '2026-12-01T10:00:00.000Z', reporter: ref('mira'), remote: false },
  ],
  closed: null,
};
const caller = tokenCaller(['mod:read', 'mod:write']);
const viewer = { actorId: caller.principal.actorId, siteRole: 'user' };
const key = { target: { kind: 'post', id }, audience: 'moderators' };

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
});

test('the scopes: the queue and a group take mod:read, the actions mod:write', () => {
  expect([list, get].map((operation) => operation.scope)).toEqual(['mod:read', 'mod:read']);
  expect([resolve, dismiss, escalate, removeReported].map((operation) => operation.scope)).toEqual(Array(4).fill('mod:write'));
});

test('the queue pages by offset with its filters; someone who moderates nothing is refused', async () => {
  core.readQueue.mockResolvedValue({ ok: true, groups: [group], next: '1' });
  const first = await callOperation(list, { caller, query: { limit: '1', tab: 'resolved', communityId: id } });
  expect(first.status).toBe(200);
  expect(core.readQueue).toHaveBeenLastCalledWith(viewer, { tab: 'resolved', sort: 'newest', limit: 1, cursor: '0', communityId: id });
  const body = first.body as { items: { subject: { community: { handle: string } } }[]; nextCursor: string };
  expect(body.items[0]?.subject.community.handle).toBe('technik@feddit.test');
  await callOperation(list, { caller, query: { cursor: body.nextCursor, sort: 'most' } });
  expect(core.readQueue).toHaveBeenLastCalledWith(viewer, { tab: 'open', sort: 'most', limit: 25, cursor: '1' });
  expect((await callOperation(list, { caller, query: { tab: 'admins' } })).status).toBe(422);

  core.readQueue.mockResolvedValue({ ok: false, reason: 'mod.moderator_required' });
  expect((await callOperation(list, { caller })).status).toBe(403);
});

test('one group by its target; none for this caller is a 404', async () => {
  core.readReportGroup.mockResolvedValue({ ok: true, group });
  expect((await callOperation(get, { caller, params: { kind: 'post', id } })).status).toBe(200);
  expect(core.readReportGroup).toHaveBeenLastCalledWith(viewer, { tab: 'open', group: key });
  core.readReportGroup.mockResolvedValue({ ok: false, reason: 'target.not_found' });
  expect((await callOperation(get, { caller, params: { kind: 'actor', id } })).status).toBe(404);
  expect((await callOperation(get, { caller, params: { kind: 'user', id } })).status).toBe(422);
});

test("the actions act on the moderators' group and answer how many reports they closed or moved", async () => {
  core.resolveReportsAs.mockResolvedValue({ ok: true, count: 3 });
  core.routeReportsAs.mockResolvedValue({ ok: true, count: 3 });
  core.removeFromReportAs.mockResolvedValue({ ok: true, count: 3 });
  const params = { kind: 'post', id };
  expect((await callOperation(resolve, { caller, params, body: { note: ' Handled ' } })).body).toEqual({ count: 3 });
  expect(core.resolveReportsAs).toHaveBeenLastCalledWith(caller.principal, key, { resolution: 'resolved', note: 'Handled' });
  expect((await callOperation(dismiss, { caller, params, body: {} })).body).toEqual({ count: 3 });
  expect(core.resolveReportsAs).toHaveBeenLastCalledWith(caller.principal, key, { resolution: 'dismissed', note: null });
  expect((await callOperation(escalate, { caller, params })).body).toEqual({ count: 3 });
  expect(core.routeReportsAs).toHaveBeenLastCalledWith(caller.principal, key, 'admins');
  expect((await callOperation(removeReported, { caller, params, body: { rule: 6, explanation: 'Spam links' } })).body).toEqual({
    count: 3,
  });
  expect(core.removeFromReportAs).toHaveBeenLastCalledWith(caller.principal, key, { rule: 6, explanation: 'Spam links' });

  core.resolveReportsAs.mockResolvedValue({ ok: false, reason: 'mod.moderator_required' });
  expect((await callOperation(resolve, { caller, params, body: {} })).status).toBe(403);
  for (const body of [
    { rule: 8, explanation: 'x' },
    { rule: 6, explanation: '' },
    { rule: 6, explanation: 'x'.repeat(2001) },
  ]) {
    expect((await callOperation(removeReported, { caller, params, body })).status).toBe(422);
  }
  expect((await callOperation(resolve, { caller, params, body: { note: 'x'.repeat(2001) } })).status).toBe(422);
});
