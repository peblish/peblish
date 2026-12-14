import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// Saved posts and followed threads, with core stubbed.

const core = vi.hoisted(() => ({
  readSaved: vi.fn(),
  savePostAs: vi.fn(),
  unsavePostAs: vi.fn(),
  watchThreadAs: vi.fn(),
  unwatchThreadAs: vi.fn(),
}));
vi.mock('@peblish/core/saves/read', () => ({ readSaved: core.readSaved, isSavedCursor: (text: string) => text.startsWith('core-') }));
vi.mock('@peblish/core/saves/saves', () => ({ savePostAs: core.savePostAs, unsavePostAs: core.unsavePostAs }));
vi.mock('@peblish/core/watches/watches', () => ({ watchThreadAs: core.watchThreadAs, unwatchThreadAs: core.unwatchThreadAs }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const list = (await import('./account-list-saved-posts.ts')).operation;
const save = (await import('./account-save-post.ts')).operation;
const unsave = (await import('./account-unsave-post.ts')).operation;
const watch = (await import('./account-watch-post.ts')).operation;
const unwatch = (await import('./account-unwatch-post.ts')).operation;
const { postId, postView } = await import('./_read-testing.ts');
const reader = tokenCaller(['account:read']);
const writer = tokenCaller(['account:write']);
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
});

test('the scopes', () => {
  expect([list.scope, save.scope, unsave.scope, watch.scope, unwatch.scope]).toEqual([
    'account:read',
    'account:write',
    'account:write',
    'account:write',
    'account:write',
  ]);
});

test("saved posts in the posts' shape, flagged ones only when asked; core's cursor rides inside the API's", async () => {
  const savedAt = '2026-12-02T08:00:00.000Z';
  core.readSaved.mockResolvedValue({
    items: [
      { ...postView(), savedAt },
      { ...postView({ id: '019a0000-0000-7000-8000-0000000000e2', sensitive: true }), savedAt },
    ],
    nextCursor: 'core-2',
  });
  const { status, body } = await callOperation(list, { caller: reader });
  expect(status).toBe(200);
  const page = body as { items: { post: { id: string }; savedAt: string }[]; nextCursor: string };
  expect(page.items.map((item) => [item.post.id, item.savedAt])).toEqual([[postId, savedAt]]);
  expect(core.readSaved).toHaveBeenLastCalledWith(expect.objectContaining({ actorId: reader.principal.actorId }), {
    cursor: undefined,
    limit: 25,
  });
  expect(((await callOperation(list, { caller: reader, query: { nsfw: 'true' } })).body as { items: unknown[] }).items).toHaveLength(2);
  await callOperation(list, { caller: reader, query: { cursor: page.nextCursor } });
  expect(core.readSaved).toHaveBeenLastCalledWith(expect.anything(), { cursor: 'core-2', limit: 25 });
  const calls = core.readSaved.mock.calls.length;
  expect((await callOperation(list, { caller: reader, query: { cursor: encode('not-from-core') } })).status).toBe(422);
  expect(core.readSaved.mock.calls.length).toBe(calls);
});

test("saving and following a thread are 204s on the caller's own account; core's refusal is passed on", async () => {
  core.savePostAs.mockResolvedValue({ ok: true, saved: true });
  core.unsavePostAs.mockResolvedValue({ ok: true, saved: false });
  core.watchThreadAs.mockResolvedValue({ ok: true, watching: true });
  core.unwatchThreadAs.mockResolvedValue({ ok: true, watching: false });
  for (const operation of [save, unsave, watch, unwatch]) {
    expect((await callOperation(operation, { caller: writer, params: { id: postId } })).status).toBe(204);
  }
  expect(core.savePostAs).toHaveBeenCalledWith(writer.principal, { postId });
  expect(core.watchThreadAs).toHaveBeenCalledWith(writer.principal, { postId });
  core.savePostAs.mockResolvedValue({ ok: false, reason: 'target.not_found' });
  expect((await callOperation(save, { caller: writer, params: { id: postId } })).status).toBe(404);
  expect((await callOperation(save, { caller: writer, params: { id: postId }, body: { ownerId: postId } })).status).toBe(422);
});
