import type { QueueGroup } from '@peblish/core/reports/read';
import type { ActorRef } from '@peblish/schema/views';
import { beforeEach, expect, test, vi } from 'vitest';
import { encodeCursor } from '../list.ts';
import { callOperation } from '../testing.ts';
import { adminCaller, expectScopes, localHandlesStub, memberCaller, refusal } from './_admin-testing.ts';
import { operation as getReport } from './admin-get-report.ts';
import { operation as listReports } from './admin-list-reports.ts';
import { operation as removeReported } from './admin-remove-reported.ts';
import { operation as resolveReports } from './admin-resolve-reports.ts';
import { operation as routeReports } from './admin-route-reports.ts';

const core = vi.hoisted(() => ({ queue: vi.fn(), group: vi.fn(), resolve: vi.fn(), route: vi.fn(), remove: vi.fn() }));
vi.mock('@peblish/core/reports/groups', () => ({ readQueueByCommunity: core.queue, readFiledReportGroup: core.group }));
vi.mock('@peblish/core/reports/actions', () => ({
  resolveReportsAs: core.resolve,
  routeReportsAs: core.route,
  removeFromReportAs: core.remove,
}));
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: localHandlesStub }));

const actor = (name: string, kind: ActorRef['kind'], local = true): ActorRef => ({
  id: kind === 'Group' ? '019a0000-0000-7000-8000-0000000000b1' : '019a0000-0000-7000-8000-0000000000b2',
  apId: `https://feddit.test/${name}`,
  kind,
  name,
  displayName: null,
  local,
  handle: local ? name : `${name}@lemmy.test`,
});
const technik = actor('technik', 'Group');
const mira = actor('mira', 'Person');
const postId = '019a0000-0000-7000-8000-0000000000d1';
const group: QueueGroup = {
  key: `moderators.${postId}`,
  target: { kind: 'post', id: postId },
  audience: 'moderators',
  escalatedBy: null,
  subject: {
    kind: 'post',
    id: postId,
    postId,
    apId: 'https://feddit.test/post/1',
    quote: 'Buy now',
    withheld: null,
    removed: false,
    deleted: false,
    author: mira,
    community: technik,
  },
  categories: ['spam'],
  count: 1,
  oldestAt: '2026-12-01T10:00:00.000Z',
  newestAt: '2026-12-01T10:00:00.000Z',
  reports: [
    {
      id: '019a0000-0000-7000-8000-0000000000e1',
      number: 7,
      category: 'spam',
      details: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      reporter: null,
      remote: true,
    },
  ],
  closed: null,
};
const key = { audience: 'moderators', kind: 'post', id: postId };

beforeEach(() => {
  vi.resetAllMocks();
  // Core's queue: everything for an admin, nothing for someone who moderates nothing.
  core.queue.mockImplementation(async (viewer: { siteRole: string }) =>
    viewer.siteRole === 'admin'
      ? { ok: true, communities: [technik], community: null, groups: [{ community: technik, openCount: 1, rows: [group] }], next: '50' }
      : { ok: false, reason: 'mod.moderator_required' },
  );
  for (const action of [core.resolve, core.route, core.remove])
    action.mockImplementation(async (principal: { siteRole: string }) =>
      principal.siteRole === 'admin' ? { ok: true, count: 1 } : { ok: false, reason: 'auth.admin_required' },
    );
});

test('the queue needs admin:read and each action admin:reports', async () => {
  await expectScopes([listReports, getReport], [resolveReports, routeReports, removeReported], 'admin:reports');
});

test('the queue lists groups with names as name@host and pages by cursor', async () => {
  const answer = await callOperation(listReports, { caller: adminCaller(), query: { tab: 'resolved', cursor: encodeCursor('50') } });
  expect(answer.status).toBe(200);
  expect(core.queue).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), {
    tab: 'resolved',
    sort: 'newest',
    community: undefined,
    cursor: '50',
  });
  expect(answer.body).toMatchObject({
    items: [
      {
        audience: 'moderators',
        community: { handle: 'technik@feddit.test', title: 'technik' },
        subject: { kind: 'post', author: { handle: 'mira@feddit.test', local: true } },
        reports: [{ number: 7, reporter: null, remote: true }],
      },
    ],
    nextCursor: encodeCursor('50'),
  });
});

test('a caller who is not an admin now is refused before the operation runs', async () => {
  // Neither reaches core.
  expect(await callOperation(listReports, { caller: memberCaller() })).toMatchObject(refusal('auth.admin_required', 403));
  const body = { resolution: 'dismissed' };
  expect(await callOperation(resolveReports, { caller: memberCaller(), params: key, body })).toMatchObject(
    refusal('auth.admin_required', 403),
  );
  expect(core.queue).not.toHaveBeenCalled();
  expect(core.resolve).not.toHaveBeenCalled();
});

test('one group answers as an item of the queue, under the tab asked for', async () => {
  core.group.mockResolvedValue({ ok: true, group, community: technik });
  const answer = await callOperation(getReport, { caller: adminCaller(), params: key, query: { tab: 'resolved' } });
  expect(answer).toMatchObject({
    status: 200,
    body: { audience: 'moderators', target: { kind: 'post', id: postId }, community: { handle: 'technik@feddit.test' } },
  });
  expect(core.group).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), {
    tab: 'resolved',
    group: { target: { kind: 'post', id: postId }, audience: 'moderators' },
  });
  core.group.mockResolvedValue({ ok: false, reason: 'target.not_found' });
  expect(await callOperation(getReport, { caller: adminCaller(), params: key })).toMatchObject(refusal('target.not_found', 404));
  expect(core.group).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tab: 'open' }));
});

test('resolve, route and remove act on the group the path names', async () => {
  const resolved = await callOperation(resolveReports, {
    caller: adminCaller(),
    params: key,
    body: { resolution: 'resolved', note: '  ok ' },
  });
  expect(resolved).toMatchObject({ status: 200, body: { count: 1 } });
  const groupKey = { target: { kind: 'post', id: postId }, audience: 'moderators' };
  expect(core.resolve).toHaveBeenCalledWith(expect.anything(), groupKey, { resolution: 'resolved', note: 'ok' });
  await callOperation(routeReports, { caller: adminCaller(), params: key, body: { to: 'admins' } });
  expect(core.route).toHaveBeenCalledWith(expect.anything(), groupKey, 'admins');
  await callOperation(removeReported, { caller: adminCaller(), params: key, body: { rule: 3, explanation: 'Spam links' } });
  expect(core.remove).toHaveBeenCalledWith(expect.anything(), groupKey, { rule: 3, explanation: 'Spam links' });
});

test('a removal needs a rule from 1 to 7 and an explanation', async () => {
  for (const body of [{ rule: 9, explanation: 'Spam' }, { rule: 2, explanation: '   ' }, { rule: 2 }]) {
    expect(await callOperation(removeReported, { caller: adminCaller(), params: key, body })).toMatchObject(refusal('form.invalid', 422));
  }
  expect(core.remove).not.toHaveBeenCalled();
});
