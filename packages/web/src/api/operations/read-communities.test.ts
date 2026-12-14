import { expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The community operations with core's directory, gate, page and feed reads stubbed.

const core = vi.hoisted(() => ({
  communityGate: vi.fn(),
  readCommunityPage: vi.fn(),
  findCommunityId: vi.fn(),
  listCommunities: vi.fn(),
  readFeed: vi.fn(),
  hasDeclaredAge: vi.fn(),
}));
vi.mock('@peblish/core/communities/page', () => ({ communityGate: core.communityGate, readCommunityPage: core.readCommunityPage }));
vi.mock('@peblish/core/communities/read', () => ({ findCommunityId: core.findCommunityId }));
vi.mock('@peblish/core/directory/read', () => ({ listCommunities: core.listCommunities }));
vi.mock('@peblish/core/communities/age', () => ({ hasDeclaredAge: core.hasDeclaredAge }));
vi.mock('@peblish/core/feeds/read', () => ({ readFeed: core.readFeed }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const operations = {
  directory: (await import('./list-communities.ts')).operation,
  community: (await import('./get-community.ts')).operation,
  lookup: (await import('./lookup-community.ts')).operation,
  posts: (await import('./list-community-posts.ts')).operation,
  moderators: (await import('./list-community-moderators.ts')).operation,
};
const { mira, remotePerson, tea } = await import('./_read-testing.ts');
const caller = tokenCaller(['read']);

const page = {
  actor: tea,
  summaryMd: 'All about **tea**.',
  summaryHtml: null,
  iconUrl: 'https://feddit.test/media/tea.webp',
  bannerUrl: null,
  sensitive: false,
  nsfl: false,
  postingRestrictedToMods: false,
  subscribers: 12,
  postCount: 40,
  createdAt: '2026-10-01T00:00:00.000Z',
  fetchedAt: null,
  languages: ['en'],
  rules: [{ position: 1, title: 'Be kind', bodyMd: null, bodyHtml: null }],
  moderators: [
    { actor: mira, role: 'owner', state: 'local', verifiedAt: null, since: '2026-10-01T00:00:00.000Z' },
    { actor: remotePerson, role: 'moderator', state: 'fresh', verifiedAt: '2026-12-01T00:00:00.000Z', since: '2026-11-01T00:00:00.000Z' },
  ],
};

test('each needs the read scope', () => {
  expect(Object.values(operations).every(({ scope }) => scope === 'read')).toBe(true);
});

test('a community by handle, with its sidebar, icon and rules', async () => {
  core.findCommunityId.mockResolvedValue(tea.id);
  core.communityGate.mockResolvedValue('none');
  core.readCommunityPage.mockResolvedValue(page);
  const { status, body } = await callOperation(operations.lookup, { caller, query: { handle: 'tea' } });
  expect(status).toBe(200);
  expect(body).toMatchObject({
    id: tea.id,
    handle: 'tea@feddit.test',
    title: 'Tea',
    description: { markdown: 'All about **tea**.' },
    icon: 'https://feddit.test/media/tea.webp',
    rules: [{ title: 'Be kind' }],
  });
  expect(body).not.toHaveProperty('refreshedAt');
});

test('a flagged community stays behind its gate, and so do its posts; the gate is asked with the nsfw choice', async () => {
  core.communityGate.mockResolvedValue('hidden');
  for (const operation of [operations.community, operations.posts, operations.moderators]) {
    const { status, body } = await callOperation(operation, { caller, params: { id: tea.id } });
    expect([status, (body as { code: string }).code]).toEqual([404, 'target.not_found']);
    expect(core.communityGate).toHaveBeenLastCalledWith(tea.id, expect.anything(), { always: false, once: [] });
    await callOperation(operation, { caller, params: { id: tea.id }, query: { nsfw: 'true' } });
    expect(core.communityGate).toHaveBeenLastCalledWith(tea.id, expect.anything(), { always: true, once: [] });
  }
  expect(core.readFeed).not.toHaveBeenCalled();
});

test("a community's posts are listed under the same choice its gate was opened with", async () => {
  core.communityGate.mockResolvedValue('none');
  core.readFeed.mockResolvedValue({ items: [], next: null });
  await callOperation(operations.posts, { caller, params: { id: tea.id } });
  expect(core.readFeed).toHaveBeenLastCalledWith(expect.objectContaining({ nsfw: { always: false, once: [] } }), expect.anything());
  await callOperation(operations.posts, { caller, params: { id: tea.id }, query: { nsfw: 'true' } });
  expect(core.readFeed).toHaveBeenLastCalledWith(expect.objectContaining({ nsfw: { always: true, once: [] } }), expect.anything());
});

test('moderators page in memory, owners first', async () => {
  core.communityGate.mockResolvedValue('none');
  core.readCommunityPage.mockResolvedValue(page);
  const first = await callOperation(operations.moderators, { caller, params: { id: tea.id }, query: { limit: '1' } });
  const { items, nextCursor } = first.body as { items: object[]; nextCursor: string };
  expect(items).toEqual([
    { person: { id: mira.id, handle: 'mira@feddit.test', local: true }, role: 'owner', state: 'local', since: page.moderators[0]?.since },
  ]);
  const second = await callOperation(operations.moderators, { caller, params: { id: tea.id }, query: { cursor: nextCursor } });
  expect(second.body).toMatchObject({ items: [{ role: 'moderator', verifiedAt: '2026-12-01T00:00:00.000Z' }], nextCursor: null });
});

test("the directory reads the offset pages a page spans, with the account's own declaration and NSFW hidden unless asked", async () => {
  core.hasDeclaredAge.mockResolvedValue(true);
  const row = (n: number) => ({
    actor: { ...tea, id: `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`, name: `c${n}`, handle: `c${n}` },
    excerpt: null,
    sensitive: false,
    nsfl: false,
    subscribers: 1,
    active: 0,
    refreshedAt: null,
    follow: 'none',
  });
  core.listCommunities.mockImplementation(async ({ page: at }: { page: number }) => ({
    rows: Array.from({ length: 25 }, (_, i) => row((at - 1) * 25 + i)),
    counts: { local: 60, all: 60 },
    page: at,
    hasNext: at < 3,
  }));
  const { body } = await callOperation(operations.directory, {
    caller,
    query: { limit: '50', cursor: Buffer.from('{"offset":20}').toString('base64url') },
  });
  const { items, nextCursor } = body as { items: { handle: string }[]; nextCursor: string };
  expect(items.map(({ handle }) => handle).slice(0, 2)).toEqual(['c20@feddit.test', 'c21@feddit.test']);
  expect(items).toHaveLength(50);
  expect(JSON.parse(Buffer.from(nextCursor, 'base64url').toString())).toEqual({ offset: 70 });
  expect(core.listCommunities).toHaveBeenCalledWith(
    { scope: 'all', sort: 'subscribers', nsfw: 'hide', q: '', page: 1 },
    { actorId: mira.id, siteRole: 'user', asMember: true, declared: true },
  );
  expect(core.hasDeclaredAge).toHaveBeenCalledWith(mira.id);
  // Show NSFW is passed on; core applies it only for a declared account (effectiveNsfw).
  core.hasDeclaredAge.mockResolvedValue(false);
  await callOperation(operations.directory, { caller, query: { nsfw: 'true' } });
  expect(core.listCommunities).toHaveBeenLastCalledWith(
    expect.objectContaining({ nsfw: 'show' }),
    expect.objectContaining({ declared: false }),
  );
});
