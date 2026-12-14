import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The comment writes with core's actions, the throttle and the read-back stubbed.

const core = vi.hoisted(() => ({
  attempt: vi.fn(),
  readPost: vi.fn(),
  readThread: vi.fn(),
  createCommentAs: vi.fn(),
  updateCommentAs: vi.fn(),
  deleteCommentAs: vi.fn(),
}));
vi.mock('@peblish/core/identity/throttle', () => ({ attempt: core.attempt, budgets: { comment: { id: { seconds: 600 } } } }));
vi.mock('@peblish/core/posts/read', () => ({ readPost: core.readPost }));
vi.mock('@peblish/core/comments/read', () => ({ readThread: core.readThread }));
vi.mock('@peblish/core/comments/actions', () => core);
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const create = (await import('./create-comment.ts')).operation;
const update = (await import('./update-comment.ts')).operation;
const remove = (await import('./delete-comment.ts')).operation;
const { commentId, commentView, postId, postView } = await import('./_read-testing.ts');

const caller = tokenCaller(['comments:write']);
const parentId = '019a0000-0000-7000-8000-0000000000f9';

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
  core.attempt.mockResolvedValue({ allowed: true });
  core.readPost.mockResolvedValue({ view: postView(), body: null, gate: 'none', moderator: false });
  core.readThread.mockResolvedValue({
    postId,
    sort: 'hot',
    comments: [{ view: commentView(), body: { kind: 'markdown', source: 'Agreed.' }, removal: null }],
    focus: null,
    moderator: false,
    next: null,
    previousVisitAt: null,
    newCount: 0,
  });
  core.createCommentAs.mockResolvedValue({ ok: true, id: commentId, apId: `https://feddit.test/comment/${commentId}` });
  core.updateCommentAs.mockResolvedValue({ ok: true, changed: true, postId });
  core.deleteCommentAs.mockResolvedValue({ ok: true });
});

test('each comment write takes comments:write', () => {
  expect([create, update, remove].map(({ scope }) => scope)).toEqual(['comments:write', 'comments:write', 'comments:write']);
});

test('a reply spends the comment budget, then is created and answered 201 in the read shape', async () => {
  const answer = await callOperation(create, { caller, params: { id: postId }, body: { body: 'Agreed.\r\n', parentId } });
  expect(answer).toMatchObject({ status: 201, body: { id: commentId, postId, body: { markdown: 'Agreed.' } } });
  expect(core.attempt).toHaveBeenCalledWith('comment', { id: caller.principal.actorId });
  expect(core.createCommentAs).toHaveBeenCalledWith(caller.principal, { postId, parentId }, { bodyMd: 'Agreed.\n' });
  expect(core.readThread).toHaveBeenCalledWith(postId, expect.anything(), expect.objectContaining({ rootId: commentId }));
  await callOperation(create, { caller, params: { id: postId }, body: { body: 'Top level.' } });
  expect(core.createCommentAs).toHaveBeenLastCalledWith(caller.principal, { postId, parentId: null }, { bodyMd: 'Top level.' });
});

test('an edit is read back under the post core names; a delete answers 204', async () => {
  const edited = await callOperation(update, { caller, params: { id: commentId }, body: { body: 'Changed.' } });
  expect(edited).toMatchObject({ status: 200, body: { id: commentId } });
  expect(core.updateCommentAs).toHaveBeenCalledWith(caller.principal, commentId, { bodyMd: 'Changed.' });
  expect(core.readThread).toHaveBeenCalledWith(postId, expect.anything(), expect.objectContaining({ rootId: commentId }));
  expect(await callOperation(remove, { caller, params: { id: commentId } })).toMatchObject({ status: 204, body: null });
  expect(core.deleteCommentAs).toHaveBeenCalledWith(caller.principal, commentId);
  expect(core.attempt).toHaveBeenCalledTimes(2);
});

test("core's refusal is the answer: a locked post, a banned member, someone else's comment, the budget spent", async () => {
  const code = (answer: { status: number; body: unknown }) => [answer.status, (answer.body as { code: string }).code];
  core.createCommentAs.mockResolvedValueOnce({ ok: false, reason: 'post.locked' });
  expect(code(await callOperation(create, { caller, params: { id: postId }, body: { body: 'Hi' } }))).toEqual([403, 'post.locked']);
  core.createCommentAs.mockResolvedValueOnce({ ok: false, reason: 'community.banned' });
  expect(code(await callOperation(create, { caller, params: { id: postId }, body: { body: 'Hi' } }))).toEqual([403, 'community.banned']);
  core.updateCommentAs.mockResolvedValueOnce({ ok: false, reason: 'comment.author_required' });
  expect((await callOperation(update, { caller, params: { id: commentId }, body: { body: 'Hi' } })).status).toBe(403);
  core.attempt.mockResolvedValueOnce({ allowed: false });
  const limited = await callOperation(remove, { caller, params: { id: commentId } });
  expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '600']);
  expect(core.deleteCommentAs).not.toHaveBeenCalled();
});

test('bad input is a 422 before the budget and core: blank, over 10,000 characters, a parent that is no id, an unknown key', async () => {
  for (const body of [
    { body: ' \n ' },
    { body: 'é'.repeat(10_001) },
    { body: 'x'.repeat(20_001) },
    { body: 'Hi', parentId: 'nope' },
    { body: 'Hi', language: 'en' },
    { body: 'Hi\u0000' },
  ]) {
    expect((await callOperation(create, { caller, params: { id: postId }, body })).status).toBe(422);
  }
  const long = await callOperation(update, { caller, params: { id: commentId }, body: { body: 'é'.repeat(10_001) } });
  expect(long).toMatchObject({ status: 422, body: { errors: [{ path: 'body.body' }] } });
  const nul = await callOperation(update, { caller, params: { id: commentId }, body: { body: 'a\u0000b' } });
  expect(nul).toMatchObject({ status: 422, body: { errors: [{ path: 'body.body' }] } });
  expect(core.attempt).not.toHaveBeenCalled();
  expect(core.createCommentAs).not.toHaveBeenCalled();
});
