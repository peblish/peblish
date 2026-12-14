import { expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The post operations (the post, its thread, one comment's page) with core's readPost and readThread stubbed.

const core = vi.hoisted(() => ({ readPost: vi.fn(), readThread: vi.fn() }));
vi.mock('@peblish/core/posts/read', () => ({ readPost: core.readPost }));
vi.mock('@peblish/core/comments/read', () => ({ readThread: core.readThread }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const { operation } = await import('./get-post.ts');
const { operation: threadOperation } = await import('./list-post-comments.ts');
const { operation: commentOperation } = await import('./get-post-comment.ts');
const { operation: modOperation } = await import('./mod-get-post.ts');
const { operation: modThreadOperation } = await import('./mod-list-post-comments.ts');
const { commentId, commentView, mira, postId, postView } = await import('./_read-testing.ts');

const page = (over: Record<string, unknown> = {}) => ({
  view: postView(),
  body: { kind: 'markdown', source: 'Steep it **short**.' },
  gate: 'none',
  moderator: false,
  ...over,
});

test('the member reads need the read scope, the moderator reads mod:read', () => {
  expect([operation, threadOperation, commentOperation].map(({ scope }) => scope)).toEqual(['read', 'read', 'read']);
  expect([modOperation, modThreadOperation].map(({ scope }) => scope)).toEqual(['mod:read', 'mod:read']);
});

test('a post with its body, handles in full and the picture through the proxy, as the account sees it', async () => {
  core.readPost.mockResolvedValue(page());
  const { status, body } = await callOperation(operation, { caller: tokenCaller(['read']), params: { id: postId } });
  expect(status).toBe(200);
  expect(body).toMatchObject({
    id: postId,
    author: { handle: 'oak@lemmy.example', displayName: 'Oak', local: false },
    community: { handle: 'tea@feddit.test', title: 'Tea', local: true },
    image: `https://feddit.test/media/proxy/x/${encodeURIComponent('https://images.example/leaf.png')}`,
    body: { markdown: 'Steep it **short**.', html: '<p>Steep it **short**.</p>' },
    myVote: 1,
  });
  expect(core.readPost).toHaveBeenCalledWith(postId, { actorId: mira.id, siteRole: 'user', asMember: true }, undefined, {
    always: false,
    once: [],
  });
});

test("a deleted post names no author to someone who is neither its author nor the community's staff", async () => {
  core.readPost.mockResolvedValue(page({ view: postView({ deleted: true, title: '', permalink: undefined }), body: null }));
  const { body } = await callOperation(operation, { caller: tokenCaller(['read']), params: { id: postId } });
  expect(body).not.toHaveProperty('author');
  expect(body).not.toHaveProperty('apId');
  expect(body).not.toHaveProperty('body');
});

test('a post behind the sensitive-content gate, or none at all, answers 404', async () => {
  core.readPost.mockResolvedValue(page({ gate: 'hidden' }));
  const gated = await callOperation(operation, { caller: tokenCaller(['read']), params: { id: postId } });
  expect([gated.status, (gated.body as { code: string }).code]).toEqual([404, 'target.not_found']);
  core.readPost.mockResolvedValue(null);
  expect((await callOperation(operation, { caller: tokenCaller(['read']), params: { id: postId } })).status).toBe(404);
});

test('nsfw=true asks core for the post as Show always would; core still asks for the declaration', async () => {
  core.readPost.mockResolvedValue(page());
  await callOperation(operation, { caller: tokenCaller(['read']), params: { id: postId }, query: { nsfw: 'true' } });
  expect(core.readPost).toHaveBeenLastCalledWith(postId, expect.anything(), undefined, { always: true, once: [] });
  const bad = await callOperation(operation, { caller: tokenCaller(['read']), params: { id: postId }, query: { nsfw: 'yes' } });
  expect(bad.body).toMatchObject({ code: 'form.invalid', errors: [{ path: 'query.nsfw' }] });
});

const thread = (comments: unknown[]) => ({
  postId,
  sort: 'hot',
  comments,
  focus: null,
  moderator: false,
  next: 'core-next',
  previousVisitAt: null,
  newCount: 0,
});

test("a thread page: comments with their text, a removed one without its author or text, and core's cursor carried", async () => {
  core.readPost.mockResolvedValue(page());
  core.readThread.mockResolvedValue(
    thread([
      { view: commentView(), body: { kind: 'markdown', source: 'Agreed.' }, removal: null },
      { view: commentView({ id: postId, removed: true, permalink: undefined }), body: null, removal: null },
    ]),
  );
  const { status, body } = await callOperation(threadOperation, {
    caller: tokenCaller(['read']),
    params: { id: postId },
    query: { sort: 'new' },
  });
  expect(status).toBe(200);
  const { items, nextCursor } = body as { items: Record<string, unknown>[]; nextCursor: string };
  expect(items[0]).toMatchObject({
    id: commentId,
    author: { handle: 'mira@feddit.test' },
    authorRole: 'moderator',
    body: { markdown: 'Agreed.' },
  });
  expect(items[1]).toMatchObject({ removed: true });
  expect(items[1]).not.toHaveProperty('author');
  expect(core.readThread).toHaveBeenCalledWith(
    postId,
    { actorId: mira.id, siteRole: 'user', asMember: true },
    { sort: 'new', after: null },
  );

  await callOperation(threadOperation, { caller: tokenCaller(['read']), params: { id: postId }, query: { cursor: nextCursor } });
  expect(core.readThread).toHaveBeenLastCalledWith(postId, expect.anything(), { sort: 'hot', after: 'core-next' });
});

test('no thread under a post removed for this caller, and no page for a comment of another post', async () => {
  core.readPost.mockResolvedValue(page({ view: postView({ removed: true }) }));
  expect((await callOperation(threadOperation, { caller: tokenCaller(['read']), params: { id: postId } })).status).toBe(404);
  core.readPost.mockResolvedValue(page());
  core.readThread.mockResolvedValue(null);
  const other = await callOperation(commentOperation, { caller: tokenCaller(['read']), params: { id: postId, commentId } });
  expect(other.status).toBe(404);
});

test("a comment's page names its post and starts from the comment", async () => {
  core.readPost.mockResolvedValue(page());
  core.readThread.mockResolvedValue(thread([{ view: commentView(), body: { kind: 'markdown', source: 'Agreed.' }, removal: null }]));
  const { body } = await callOperation(commentOperation, { caller: tokenCaller(['read']), params: { id: postId, commentId } });
  expect(body).toMatchObject({
    post: { id: postId, title: 'Green tea', community: { handle: 'tea@feddit.test' } },
    items: [{ id: commentId }],
  });
  expect(core.readThread).toHaveBeenLastCalledWith(postId, expect.anything(), { sort: 'hot', after: null, rootId: commentId });
});

test("read always asks core for a member's view; mod:read asks for the moderator's and answers what core decides", async () => {
  const moderator = { actorId: mira.id, siteRole: 'user', asMember: false };
  const removed = postView({ removed: true });
  core.readPost.mockResolvedValue(page({ view: removed, moderator: true }));
  const shown = await callOperation(modOperation, { caller: tokenCaller(['mod:read']), params: { id: postId } });
  expect(shown.status).toBe(200);
  expect(shown.body).toMatchObject({ removed: true, title: 'Green tea', author: { handle: 'oak@lemmy.example' } });
  expect(core.readPost).toHaveBeenLastCalledWith(postId, moderator, undefined, expect.anything());

  core.readThread.mockResolvedValue(
    thread([{ view: commentView({ removed: true, permalink: undefined }), body: null, removal: { reason: null } }]),
  );
  const listed = await callOperation(modThreadOperation, { caller: tokenCaller(['mod:read']), params: { id: postId } });
  expect((listed.body as { items: unknown[] }).items).toEqual([expect.objectContaining({ removed: true, author: expect.anything() })]);
  expect(core.readThread).toHaveBeenLastCalledWith(postId, moderator, expect.anything());

  // Where core answers the member view (the caller moderates elsewhere), so does mod:read: no thread under a removed post.
  core.readPost.mockResolvedValue(page({ view: removed, moderator: false }));
  expect((await callOperation(modThreadOperation, { caller: tokenCaller(['mod:read']), params: { id: postId } })).status).toBe(404);
});
