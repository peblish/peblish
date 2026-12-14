import { expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// GET /feeds/{feed} with core's feed read stubbed.

const core = vi.hoisted(() => ({ readFeedSnapshot: vi.fn() }));
vi.mock('@peblish/core/feeds/read', () => ({ readFeedSnapshot: core.readFeedSnapshot }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const { operation } = await import('./list-feed-posts.ts');
const { mira, postView } = await import('./_read-testing.ts');

test('needs the read scope', () => {
  expect(operation.scope).toBe('read');
});

test("subscribed is the account's followed communities, read with the sort, window and page size asked for", async () => {
  core.readFeedSnapshot.mockResolvedValue({
    items: [postView({ editedAt: null, thumbnailUrl: 'https://feddit.test/media/leaf.webp' })],
    next: null,
  });
  const { status, body } = await callOperation(operation, {
    caller: tokenCaller(['read']),
    params: { feed: 'subscribed' },
    query: { sort: 'top', period: 'week', limit: '10' },
  });
  expect(status).toBe(200);
  expect(body).toMatchObject({
    items: [{ title: 'Green tea', thumbnail: 'https://feddit.test/media/leaf.webp', upvotes: 3 }],
    nextCursor: null,
  });
  expect((body as { items: object[] }).items[0]).not.toHaveProperty('editedAt');
  expect(core.readFeedSnapshot).toHaveBeenCalledWith(
    { feed: 'subscribed', sort: 'top', period: 'week', cursor: undefined, limit: 10, nsfw: { always: false, once: [] }, pinned: true },
    { actorId: mira.id, siteRole: 'user', asMember: true },
  );
});

test('a feed the website does not offer, a limit above 50 and a cursor not from a page are refused', async () => {
  const moderating = await callOperation(operation, { caller: tokenCaller(['read']), params: { feed: 'moderating' } });
  expect(moderating.status).toBe(422);
  const big = await callOperation(operation, { caller: tokenCaller(['read']), params: { feed: 'all' }, query: { limit: '51' } });
  expect(big.status).toBe(422);
  const forged = await callOperation(operation, { caller: tokenCaller(['read']), params: { feed: 'all' }, query: { cursor: 'not-ours' } });
  expect(forged.body).toMatchObject({ code: 'form.invalid', errors: [{ path: 'query.cursor' }] });
});
