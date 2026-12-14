import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The post writes with core's actions, authorize, the link preview, the throttle and the post limit stubbed.

const core = vi.hoisted(() => ({
  authorize: vi.fn(),
  attempt: vi.fn(),
  fetchLinkPreview: vi.fn(),
  readPost: vi.fn(),
  createPostAs: vi.fn(),
  updatePostAs: vi.fn(),
  deletePostAs: vi.fn(),
  restorePostAs: vi.fn(),
  countPost: vi.fn(),
  refund: vi.fn(),
}));
vi.mock('@peblish/core/authz/authorize', () => ({ authorize: core.authorize }));
vi.mock('@peblish/core/identity/throttle', () => ({ attempt: core.attempt, budgets: { 'link-preview': { id: { seconds: 600 } } } }));
vi.mock('@peblish/core/links/preview', () => ({ fetchLinkPreview: core.fetchLinkPreview }));
vi.mock('@peblish/core/posts/read', () => ({ readPost: core.readPost }));
vi.mock('@peblish/core/posts/actions', () => core);
vi.mock('@peblish/core/posts/limit', () => ({ countPost: core.countPost }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const create = (await import('./create-post.ts')).operation;
const update = (await import('./update-post.ts')).operation;
const remove = (await import('./delete-post.ts')).operation;
const restore = (await import('./restore-post.ts')).operation;
const { postId, postView, tea } = await import('./_read-testing.ts');

const caller = tokenCaller(['posts:write']);
const communityId = tea.id;
const link = 'https://tea.example/steeping';
const page = (over: Record<string, unknown> = {}) => ({
  view: postView({ url: null, urlContentType: null, ...over }),
  body: { kind: 'markdown', source: 'Steep it short.' },
  gate: 'none',
  moderator: false,
});
const preview = { title: 'How to steep', description: null, urlContentType: 'text/html', thumbnailUrl: 'https://tea.example/leaf.png' };

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset();
  core.authorize.mockResolvedValue({ ok: true, grant: {} });
  core.attempt.mockResolvedValue({ allowed: true });
  core.fetchLinkPreview.mockResolvedValue({ ok: true, ...preview });
  core.readPost.mockResolvedValue(page());
  core.createPostAs.mockResolvedValue({ ok: true, id: postId, apId: `https://feddit.test/post/${postId}` });
  core.updatePostAs.mockResolvedValue({ ok: true, changed: true });
  core.countPost.mockResolvedValue({ ok: true, refund: core.refund });
});

test('each post write takes posts:write', () => {
  expect([create, update, remove, restore].map(({ scope }) => scope)).toEqual(['posts:write', 'posts:write', 'posts:write', 'posts:write']);
});

test('a text post is created as core takes it and answered 201 in the read shape, read with the show choice', async () => {
  const answer = await callOperation(create, {
    caller,
    body: { communityId, title: '  Green \n tea ', body: 'Steep it\r\nshort.', sensitive: true },
  });
  expect(answer).toMatchObject({ status: 201, body: { id: postId, title: 'Green tea', body: { markdown: 'Steep it short.' } } });
  expect(core.createPostAs).toHaveBeenCalledWith(caller.principal, communityId, {
    title: 'Green tea',
    sensitive: true,
    bodyMd: 'Steep it\nshort.',
  });
  expect(core.readPost).toHaveBeenCalledWith(postId, expect.anything(), undefined, { always: true, once: [] });
  expect(core.attempt).not.toHaveBeenCalled();
});

test("a link post spends the link-preview budget after the precheck, then takes the page's preview and title", async () => {
  core.readPost.mockResolvedValue(page({ url: link }));
  const answer = await callOperation(create, { caller, body: { communityId, url: link } });
  expect(answer.status).toBe(201);
  expect(core.authorize).toHaveBeenCalledWith('post.create', caller.principal, { communityId });
  expect(core.attempt).toHaveBeenCalledWith('link-preview', { id: caller.principal.actorId });
  const order = [core.authorize, core.attempt, core.fetchLinkPreview, core.createPostAs].map((fn) => fn.mock.invocationCallOrder[0]);
  expect(order).toEqual([...order].sort((a, b) => a! - b!));
  expect(core.createPostAs).toHaveBeenCalledWith(caller.principal, communityId, {
    title: 'How to steep',
    sensitive: false,
    url: link,
    thumbnailUrl: preview.thumbnailUrl,
    urlContentType: preview.urlContentType,
  });

  // With previews switched off the post goes ahead without one; without a title of its own it cannot.
  core.fetchLinkPreview.mockResolvedValue({ ok: false, reason: 'site.disabled' });
  await callOperation(create, { caller, body: { communityId, url: link, title: 'Mine' } });
  expect(core.createPostAs).toHaveBeenLastCalledWith(caller.principal, communityId, { title: 'Mine', sensitive: false, url: link });
  const untitled = await callOperation(create, { caller, body: { communityId, url: link } });
  expect(untitled).toMatchObject({ status: 422, body: { code: 'form.invalid', errors: [{ path: 'body.title' }] } });
});

test("core's refusal is the answer, before any fetch: a banned member, a removed community, the budget spent", async () => {
  core.authorize.mockResolvedValueOnce({ ok: false, reason: 'community.banned' });
  const banned = await callOperation(create, { caller, body: { communityId, url: link } });
  expect([banned.status, (banned.body as { code: string }).code]).toEqual([403, 'community.banned']);
  expect(core.attempt).not.toHaveBeenCalled();
  expect(core.fetchLinkPreview).not.toHaveBeenCalled();

  core.createPostAs.mockResolvedValueOnce({ ok: false, reason: 'community.removed' });
  expect((await callOperation(create, { caller, body: { communityId, title: 'Hi' } })).status).toBe(404);

  core.attempt.mockResolvedValueOnce({ allowed: false });
  const limited = await callOperation(create, { caller, body: { communityId, url: link } });
  expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '600']);
  expect(core.fetchLinkPreview).not.toHaveBeenCalled();
  expect(core.createPostAs).toHaveBeenCalledTimes(1);
});

test('bad input is a 422 before core: a long title, an address with credentials, a body on a link post, a preview field', async () => {
  for (const body of [
    { communityId, title: 'é'.repeat(201) },
    { communityId, title: 'x'.repeat(801) },
    { communityId, title: '   ' },
    { communityId, url: 'https://name:secret@tea.example/' },
    { communityId, url: 'ftp://tea.example/' },
    { communityId, title: 'Hi', url: link, body: 'words' },
    { communityId, title: 'Hi', url: link, thumbnailUrl: 'https://tea.example/x.png' },
    { title: 'Hi' },
  ]) {
    expect((await callOperation(create, { caller, body })).status, JSON.stringify(body).slice(0, 60)).toBe(422);
  }
  const long = await callOperation(create, { caller, body: { communityId, title: 'é'.repeat(201) } });
  expect(long.body).toMatchObject({ errors: [{ path: 'body.title' }] });
  expect(core.authorize).not.toHaveBeenCalled();
  expect(core.createPostAs).not.toHaveBeenCalled();
});

test('text with a NUL is a 422 naming its field, before any budget, fetch or core', async () => {
  for (const [body, path] of [
    [{ communityId, title: 'Green\u0000tea' }, 'body.title'],
    [{ communityId, title: 'Green tea', body: 'Steep\u0000' }, 'body.body'],
    [{ communityId, url: `${link}?q=\u0000` }, 'body.url'],
  ] as const) {
    expect(await callOperation(create, { caller, body }), path).toMatchObject({ status: 422, body: { errors: [{ path }] } });
  }
  const edit = await callOperation(update, { caller, params: { id: postId }, body: { body: 'a\u0000b' } });
  expect(edit).toMatchObject({ status: 422, body: { errors: [{ path: 'body.body' }] } });
  expect(core.authorize).not.toHaveBeenCalled();
  expect(core.attempt).not.toHaveBeenCalled();
  expect(core.fetchLinkPreview).not.toHaveBeenCalled();
});

test("an edit changes the fields sent; a link post's new address gets its preview, the same one is not fetched", async () => {
  core.readPost.mockResolvedValue(page({ url: link }));
  const moved = await callOperation(update, { caller, params: { id: postId }, body: { url: 'https://tea.example/brewing' } });
  expect(moved.status).toBe(200);
  expect(core.authorize).toHaveBeenCalledWith('post.update', caller.principal, { postId });
  expect(core.updatePostAs).toHaveBeenLastCalledWith(caller.principal, postId, {
    url: 'https://tea.example/brewing',
    thumbnailUrl: preview.thumbnailUrl,
    urlContentType: preview.urlContentType,
  });
  await callOperation(update, { caller, params: { id: postId }, body: { url: link, title: 'Renamed' } });
  expect(core.fetchLinkPreview).toHaveBeenCalledTimes(1);
  expect(core.updatePostAs).toHaveBeenLastCalledWith(caller.principal, postId, { url: link, title: 'Renamed' });
});

test("an edit that would change the post's kind is core's post.kind_fixed, with nothing fetched", async () => {
  core.updatePostAs.mockResolvedValue({ ok: false, reason: 'post.kind_fixed' });
  const answer = await callOperation(update, { caller, params: { id: postId }, body: { url: link } });
  expect([answer.status, (answer.body as { code: string }).code]).toEqual([422, 'post.kind_fixed']);
  core.readPost.mockResolvedValue(page({ url: link }));
  const bodied = await callOperation(update, { caller, params: { id: postId }, body: { url: 'https://tea.example/b', body: 'Words' } });
  expect((bodied.body as { code: string }).code).toBe('post.kind_fixed');
  expect(core.fetchLinkPreview).not.toHaveBeenCalled();
  expect((await callOperation(update, { caller, params: { id: postId }, body: { title: 'x'.repeat(201) } })).status).toBe(422);
  expect(core.updatePostAs).toHaveBeenCalledTimes(2);
});

test('delete answers 204, restore the post; their refusals are passed on', async () => {
  core.deletePostAs.mockResolvedValueOnce({ ok: true });
  expect(await callOperation(remove, { caller, params: { id: postId } })).toMatchObject({ status: 204, body: null });
  expect(core.deletePostAs).toHaveBeenCalledWith(caller.principal, postId);
  core.restorePostAs.mockResolvedValueOnce({ ok: true });
  expect(await callOperation(restore, { caller, params: { id: postId } })).toMatchObject({ status: 200, body: { id: postId } });
  core.restorePostAs.mockResolvedValueOnce({ ok: false, reason: 'post.author_required' });
  expect((await callOperation(restore, { caller, params: { id: postId } })).status).toBe(403);
  expect((await callOperation(remove, { caller, params: { id: 'nope' } })).status).toBe(422);
});

test("a create counts against the site's post limit after the precheck and before any fetch; a post not made gives it back", async () => {
  core.readPost.mockResolvedValue(page({ url: link }));
  expect((await callOperation(create, { caller, body: { communityId, url: link } })).status).toBe(201);
  expect(core.countPost).toHaveBeenCalledWith(caller.principal.actorId);
  const order = [core.authorize, core.countPost, core.fetchLinkPreview].map((fn) => fn.mock.invocationCallOrder[0]);
  expect(order).toEqual([...order].sort((a, b) => a! - b!));
  expect(core.refund).not.toHaveBeenCalled();

  core.createPostAs.mockResolvedValueOnce({ ok: false, reason: 'community.removed' });
  expect((await callOperation(create, { caller, body: { communityId, title: 'Hi' } })).status).toBe(404);
  expect(core.refund).toHaveBeenCalledTimes(1);

  for (const fn of Object.values(core)) fn.mockClear();
  core.countPost.mockResolvedValueOnce({ ok: false, reason: 'post.too_soon', secondsLeft: 90 });
  const refused = await callOperation(create, { caller, body: { communityId, url: link } });
  expect([refused.status, (refused.body as { code: string }).code, refused.headers.get('retry-after')]).toEqual([
    429,
    'rate.limited',
    '90',
  ]);
  for (const fn of [core.attempt, core.fetchLinkPreview, core.createPostAs]) expect(fn).not.toHaveBeenCalled();

  // A refused account is not counted at all; an edit is no new post.
  core.authorize.mockResolvedValueOnce({ ok: false, reason: 'community.banned' });
  expect((await callOperation(create, { caller, body: { communityId, title: 'Hi' } })).status).toBe(403);
  expect((await callOperation(update, { caller, params: { id: postId }, body: { title: 'Renamed' } })).status).toBe(200);
  expect(core.countPost).toHaveBeenCalledTimes(1);
});
