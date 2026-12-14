import { expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The person operations with core's profile, activity and label reads stubbed.

const core = vi.hoisted(() => ({ labelActors: vi.fn(), readProfile: vi.fn(), readActivity: vi.fn(), readModerates: vi.fn() }));
vi.mock('@peblish/core/modlog/describe', () => ({ labelActors: core.labelActors }));
vi.mock('@peblish/core/profiles/read', () => ({ readProfile: core.readProfile, readActivity: core.readActivity }));
vi.mock('@peblish/core/profiles/moderates', () => ({ readModerates: core.readModerates }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const operations = {
  person: (await import('./get-person.ts')).operation,
  lookup: (await import('./lookup-person.ts')).operation,
  posts: (await import('./list-person-posts.ts')).operation,
  comments: (await import('./list-person-comments.ts')).operation,
};
const { commentView, postView, remotePerson, tea } = await import('./_read-testing.ts');
const caller = tokenCaller(['read']);

const profile = (over: Record<string, unknown> = {}) => ({
  actor: remotePerson,
  iconUrl: 'https://lemmy.example/pictrs/oak.png',
  bio: { kind: 'html', html: '<p>Grows tea.</p>', baseUrl: remotePerson.apId },
  joinedAt: '2026-01-01T00:00:00.000Z',
  counts: { posts: 4, comments: 9 },
  badges: { admin: false, moderator: true, bot: false, you: false },
  home: { host: 'lemmy.example', refreshedAt: '2026-12-10T00:00:00.000Z' },
  state: 'live',
  blocked: null,
  moderatedCommunities: [],
  indexable: true,
  ...over,
});

test('each needs the read scope', () => {
  expect(Object.values(operations).every(({ scope }) => scope === 'read')).toBe(true);
});

test('a person by id: their profile, avatar through the proxy, and the communities they moderate', async () => {
  core.labelActors.mockResolvedValue(
    new Map([[remotePerson.id, { id: remotePerson.id, handle: 'oak@lemmy.example', local: false, host: 'lemmy.example', kind: 'Person' }]]),
  );
  core.readProfile.mockResolvedValue(profile());
  core.readModerates.mockResolvedValue({ communities: [tea], more: false });
  const { status, body } = await callOperation(operations.person, { caller, params: { id: remotePerson.id } });
  expect(status).toBe(200);
  expect(body).toMatchObject({
    handle: 'oak@lemmy.example',
    avatar: `https://feddit.test/media/proxy/x/${encodeURIComponent('https://lemmy.example/pictrs/oak.png')}`,
    bio: { html: '<p>Grows tea.</p>' },
    moderator: true,
    deleted: false,
    moderates: [{ handle: 'tea@feddit.test', title: 'Tea' }],
  });
  expect(body).not.toHaveProperty('bio.markdown');
  expect(core.readProfile).toHaveBeenCalledWith('oak@lemmy.example', expect.anything(), undefined, { always: false, once: [] });
  // The communities listed open under the same choice (GET /communities/{id}).
  expect(core.readModerates).toHaveBeenCalledWith(remotePerson.id, expect.anything(), undefined, { always: false, once: [] });
});

test('a local person is looked up by the full handle the API writes', async () => {
  core.readProfile.mockResolvedValue(profile());
  core.readModerates.mockResolvedValue({ communities: [], more: false });
  await callOperation(operations.lookup, { caller, query: { handle: 'mira@feddit.test' } });
  expect(core.readProfile).toHaveBeenLastCalledWith('mira', expect.anything(), undefined, { always: false, once: [] });
});

test('an id that names a community is no person', async () => {
  core.labelActors.mockResolvedValue(new Map([[tea.id, { id: tea.id, handle: 'tea', local: true, host: 'feddit.test', kind: 'Group' }]]));
  const { status } = await callOperation(operations.person, { caller, params: { id: tea.id } });
  expect(status).toBe(404);
});

test("a person's posts and comments; none of someone the account blocks", async () => {
  core.labelActors.mockResolvedValue(
    new Map([[remotePerson.id, { id: remotePerson.id, handle: 'oak@lemmy.example', local: false, host: 'lemmy.example', kind: 'Person' }]]),
  );
  core.readProfile.mockResolvedValue(profile());
  core.readActivity.mockResolvedValueOnce({ items: [{ kind: 'post', post: postView() }], next: null });
  const posts = await callOperation(operations.posts, { caller, params: { id: remotePerson.id }, query: { sort: 'top' } });
  expect(posts.body).toMatchObject({ items: [{ title: 'Green tea' }], nextCursor: null });
  // Flagged posts are listed under the same choice a fetch of one would be made with.
  expect(core.readActivity).toHaveBeenLastCalledWith(
    expect.objectContaining({ tab: 'posts', postsNsfw: { always: false, once: [] } }),
    expect.anything(),
  );

  core.readActivity.mockResolvedValueOnce({
    items: [
      {
        kind: 'comment',
        comment: {
          view: commentView({ author: remotePerson, authorBadge: null }),
          body: { kind: 'markdown', source: 'Hi' },
          post: { id: postView().id, title: 'Green tea' },
          community: tea,
        },
      },
    ],
    next: null,
  });
  const comments = await callOperation(operations.comments, { caller, params: { id: remotePerson.id }, query: { nsfw: 'true' } });
  expect(core.readActivity).toHaveBeenLastCalledWith(
    expect.objectContaining({ tab: 'comments', nsfw: { always: true, once: [] } }),
    expect.anything(),
  );
  expect(comments.body).toMatchObject({
    items: [{ body: { markdown: 'Hi' }, post: { title: 'Green tea' }, community: { handle: 'tea@feddit.test' } }],
  });

  core.readProfile.mockResolvedValue(profile({ blocked: 'actor' }));
  core.readActivity.mockClear();
  const blocked = await callOperation(operations.comments, { caller, params: { id: remotePerson.id } });
  expect(blocked.body).toEqual({ items: [], nextCursor: null });
  expect(core.readActivity).not.toHaveBeenCalled();
});
