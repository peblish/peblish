import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The inbox, with core stubbed.

const core = vi.hoisted(() => ({
  readInbox: vi.fn(),
  markNotificationAs: vi.fn(),
  markAllNotificationsReadAs: vi.fn(),
  undoMarkAllReadAs: vi.fn(),
}));
vi.mock('@peblish/core/notifications/read', () => ({ readInbox: core.readInbox }));
vi.mock('@peblish/core/notifications/service', () => ({
  markNotificationAs: core.markNotificationAs,
  markAllNotificationsReadAs: core.markAllNotificationsReadAs,
  undoMarkAllReadAs: core.undoMarkAllReadAs,
}));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);

const list = (await import('./account-list-notifications.ts')).operation;
const read = (await import('./account-read-notification.ts')).operation;
const unread = (await import('./account-unread-notification.ts')).operation;
const readAll = (await import('./account-read-all-notifications.ts')).operation;
const undo = (await import('./account-undo-read-all.ts')).operation;
const { commentId, postId } = await import('./_read-testing.ts');
const reader = tokenCaller(['account:read']);
const writer = tokenCaller(['account:write']);
const noticeId = '019a0000-0000-7000-8000-00000000aa01';

const item = (over: Record<string, unknown> = {}) => ({
  id: noticeId,
  kind: 'reply',
  read: false,
  createdAt: '2026-12-03T09:00:00.000Z',
  actor: { id: '019a0000-0000-7000-8000-0000000000b1', name: 'oak', displayName: null, handle: 'oak@lemmy.example', local: false },
  actorWithheld: null,
  community: { id: '019a0000-0000-7000-8000-0000000000d1', name: 'tea', displayName: 'Tea', handle: 'tea', local: true },
  postId,
  commentId,
  postTitle: 'Green tea',
  about: 'comment',
  replyTo: 'post',
  withheld: null,
  excerpt: 'Steep it short.',
  statement: null,
  ...over,
});

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
});

test('the scopes', () => {
  expect([list.scope, read.scope, unread.scope, readAll.scope, undo.scope]).toEqual([
    'account:read',
    'account:write',
    'account:write',
    'account:write',
    'account:write',
  ]);
});

test('a page of the inbox as it shows it, with the unread counts; what the inbox withholds stays out', async () => {
  core.readInbox.mockResolvedValue({
    items: [
      item(),
      item({
        id: '019a0000-0000-7000-8000-00000000aa02',
        kind: 'mod_remove',
        actor: null,
        actorWithheld: null,
        commentId: null,
        postTitle: null,
        about: 'post',
        replyTo: null,
        withheld: 'removed',
        excerpt: null,
        statement: { modlogId: '019a0000-0000-7000-8000-00000000bb01', reason: null, reasonWithheld: true, public: false },
      }),
    ],
    next: '019a0000-0000-7000-8000-00000000aa02',
    unread: 2,
    unreadByGroup: { replies: 1, mentions: 0, content: 1, account: 0 },
  });
  const { status, body } = await callOperation(list, { caller: reader, query: { filter: 'unread', limit: '2' } });
  expect(status).toBe(200);
  const page = body as { items: Record<string, unknown>[]; nextCursor: string; unread: number };
  expect(page.items[0]).toMatchObject({
    actor: { handle: 'oak@lemmy.example', local: false },
    community: { handle: 'tea@feddit.test', title: 'Tea' },
    excerpt: 'Steep it short.',
  });
  expect(page.items[1]).toEqual({
    id: '019a0000-0000-7000-8000-00000000aa02',
    kind: 'mod_remove',
    read: false,
    createdAt: '2026-12-03T09:00:00.000Z',
    community: { id: '019a0000-0000-7000-8000-0000000000d1', handle: 'tea@feddit.test', title: 'Tea', local: true },
    postId,
    about: 'post',
    withheld: 'removed',
    statement: { modlogId: '019a0000-0000-7000-8000-00000000bb01', reasonWithheld: true, public: false },
  });
  expect(core.readInbox).toHaveBeenLastCalledWith(expect.objectContaining({ actorId: reader.principal.actorId }), {
    filter: 'unread',
    cursor: null,
    limit: 2,
  });
  await callOperation(list, { caller: reader, query: { cursor: page.nextCursor } });
  expect(core.readInbox).toHaveBeenLastCalledWith(expect.anything(), {
    filter: 'all',
    cursor: '019a0000-0000-7000-8000-00000000aa02',
    limit: 25,
  });
  expect((await callOperation(list, { caller: reader, query: { filter: 'spam' } })).status).toBe(422);
});

test("marking read and unread; another account's notice is core's refusal", async () => {
  core.markNotificationAs.mockResolvedValue({ ok: true, changed: true });
  expect((await callOperation(read, { caller: writer, params: { id: noticeId } })).status).toBe(204);
  expect(core.markNotificationAs).toHaveBeenLastCalledWith(writer.principal, noticeId, true);
  expect((await callOperation(unread, { caller: writer, params: { id: noticeId } })).status).toBe(204);
  expect(core.markNotificationAs).toHaveBeenLastCalledWith(writer.principal, noticeId, false);
  core.markNotificationAs.mockResolvedValue({ ok: false, reason: 'notification.not_yours' });
  expect((await callOperation(read, { caller: writer, params: { id: noticeId } })).status).toBe(403);
});

test('mark all read answers its batch, which undoes it; a batch that is none is a 422 before core', async () => {
  core.markAllNotificationsReadAs.mockResolvedValue({ ok: true, count: 3, batch: '1765000000000001' });
  expect((await callOperation(readAll, { caller: writer })).body).toEqual({ count: 3, batch: '1765000000000001' });
  core.markAllNotificationsReadAs.mockResolvedValue({ ok: true, count: 0, batch: null });
  expect((await callOperation(readAll, { caller: writer })).body).toEqual({ count: 0 });
  core.undoMarkAllReadAs.mockResolvedValue({ ok: true, count: 3 });
  expect((await callOperation(undo, { caller: writer, body: { batch: '1765000000000001' } })).body).toEqual({ count: 3 });
  expect(core.undoMarkAllReadAs).toHaveBeenCalledWith(writer.principal, '1765000000000001');
  for (const batch of ['0', '12345678901234567890', 'abc'])
    expect((await callOperation(undo, { caller: writer, body: { batch } })).status).toBe(422);
  expect(core.undoMarkAllReadAs).toHaveBeenCalledTimes(1);
});
