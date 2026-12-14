import type { PeerRow } from '@peblish/core/peers/read';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation } from '../testing.ts';
import { adminCaller, expectScopes, memberCaller, refusal, refusedUnlessAdmin } from './_admin-testing.ts';
import { operation as actOnPeer } from './admin-act-on-peer.ts';
import { operation as listPeers } from './admin-list-peers.ts';

const core = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), update: vi.fn() }));
vi.mock('@peblish/core/peers/read', () => ({ pagePeers: core.list, readPeer: core.read }));
vi.mock('@peblish/core/peers/service', () => ({ updatePeerAs: core.update }));

const lemmy: PeerRow = {
  instanceId: '019a0000-0000-7000-8000-0000000000c5',
  domain: 'lemmy.test',
  software: 'lemmy',
  people: 2,
  lastHeardAt: '2026-12-01T10:00:00.000Z',
  dormant: false,
  media: 'quarantined',
  inboxPaused: false,
  blocked: true,
  reason: 'Spam wave',
  purgedAt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  core.list.mockImplementation(refusedUnlessAdmin({ peers: [lemmy, { ...lemmy, domain: 'mbin.test' }], trusted: ['lemmy.test'] }));
  core.read.mockImplementation(refusedUnlessAdmin({ peer: lemmy, trusted: [] }));
  core.update.mockImplementation(refusedUnlessAdmin({ instanceId: lemmy.instanceId, modlogId: '019a0000-0000-7000-8000-0000000000f3' }));
});

test('the list needs admin:read and an action admin:peers', async () => {
  await expectScopes([listPeers], [actOnPeer], 'admin:peers');
});

test('peers list a page at a time by domain, with their controls and whether the modlog trusts them', async () => {
  const first = await callOperation(listPeers, { caller: adminCaller(), query: { limit: '1' } });
  expect(first).toMatchObject({
    status: 200,
    body: { items: [{ id: lemmy.instanceId, domain: 'lemmy.test', blocked: true, trusted: true }] },
  });
  expect(core.list).toHaveBeenLastCalledWith(expect.anything(), { after: null, limit: 1 });
  await callOperation(listPeers, { caller: adminCaller(), query: { cursor: (first.body as { nextCursor: string }).nextCursor } });
  expect(core.list).toHaveBeenLastCalledWith(expect.anything(), { after: 'lemmy.test', limit: 25 });
});

test('the peers cursor is a domain as the instances table holds it; anything else is a 422 that reaches no query', async () => {
  const at = (after: string) => Buffer.from(JSON.stringify({ after })).toString('base64url');
  for (const after of ['lemmy.test', 'lab.test:8443', '[2001:db8::1]:8443', 'x_y.test']) {
    expect((await callOperation(listPeers, { caller: adminCaller(), query: { cursor: at(after) } })).status).toBe(200);
    expect(core.list).toHaveBeenLastCalledWith(expect.anything(), { after, limit: 25 });
  }
  core.list.mockClear();
  for (const after of ['lemmy.test\u0000', 'lemmy\n.test', 'Lemmy.Test', 'lemmy.test/path', '', 'a'.repeat(261)]) {
    const answer = await callOperation(listPeers, { caller: adminCaller(), query: { cursor: at(after) } });
    expect(answer).toMatchObject({ status: 422, body: { code: 'form.invalid', errors: [{ path: 'query.cursor' }] } });
  }
  expect(core.list).not.toHaveBeenCalled();
});

test('a caller who is not an admin now is refused before the operation runs', async () => {
  expect(await callOperation(listPeers, { caller: memberCaller() })).toMatchObject(refusal('auth.admin_required', 403));
  const params = { domain: 'lemmy.test', action: 'block' };
  expect(await callOperation(actOnPeer, { caller: memberCaller(), params, body: {} })).toMatchObject(refusal('auth.admin_required', 403));
});

test("each action is the Peers tab's button, by host, and answers the peer", async () => {
  const blocked = await callOperation(actOnPeer, {
    caller: adminCaller(),
    params: { domain: 'Lemmy.Test', action: 'block' },
    body: { reason: ' Spam ' },
  });
  expect(blocked).toMatchObject({ status: 200, body: { domain: 'lemmy.test' } });
  expect(core.read).toHaveBeenCalledWith(expect.anything(), lemmy.instanceId);
  expect(core.update).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), 'lemmy.test', { blocked: true, reason: 'Spam' });
  for (const action of ['mute', 'purge'])
    expect(await callOperation(actOnPeer, { caller: adminCaller(), params: { domain: 'lemmy.test', action }, body: {} })).toMatchObject(
      refusal('form.invalid', 422),
    );
});
