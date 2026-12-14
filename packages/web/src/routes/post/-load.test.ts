import type { PostPage } from '@peblish/core/posts/read';
import type { ActorRef, PostView } from '@peblish/schema/views';
import { describe, expect, test, vi } from 'vitest';

// The post page's loader itself (its handler, with createServerFn handing it back as it is): a
// removed post's author reaches the page data only for its author and the moderators.

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ validator: () => ({ handler: <F>(fn: F) => fn }) }),
}));
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => 'en' }));
const state = vi.hoisted(() => ({ viewer: 'reader', moderator: false }));
vi.mock('../../server/auth.ts', () => ({
  pageSession: async () => ({ view: { actorId: state.viewer, siteRole: 'user' } }),
}));
vi.mock('../../server/markdown.ts', () => ({
  // The image rule hands back a marked copy of the address, so a test can see which pictures were resolved.
  createMarkdownRenderer: async () => ({
    render: () => ({ html: '' }),
    sanitize: () => ({ html: '' }),
    image: (url: string | null) => url && `/proxy?${url}`,
  }),
}));
vi.mock('../c/-gate.ts', () => ({ requestNsfw: () => ({ always: false, once: [] }), gateData: () => null }));
vi.mock('./$id/comments/-thread.ts', () => ({ loadThread: async () => null }));
vi.mock('@peblish/core/posts/read', () => ({ readPost: async () => page(state.moderator) }));
vi.mock('@peblish/core/posts/facts', () => ({ threadFacts: async () => null }));
const { loadPost } = await import('./-load.ts');

const carol: ActorRef = {
  id: '019a0000-0000-7000-8000-0000000ca201',
  apId: 'https://other.example/users/carol',
  kind: 'Person',
  name: 'carol',
  displayName: 'Carol in full',
  local: false,
  handle: 'carol@other.example',
};

function page(moderator: boolean): PostPage {
  const view: PostView = {
    id: '019a0000-0000-7000-8000-000000000b05',
    apId: 'https://other.example/users/carol/statuses/9',
    title: '',
    url: null,
    urlContentType: null,
    thumbnailUrl: null,
    contentHtml: null,
    excerpt: null,
    author: carol,
    authorIconUrl: 'https://other.example/carol.png',
    communityIconUrl: 'https://feddit.test/news.png',
    authorBadge: 'moderator',
    community: {
      id: '019a0000-0000-7000-8000-0000000c0111',
      apId: 'https://feddit.test/c/news',
      kind: 'Group',
      name: 'news',
      displayName: null,
      local: true,
      handle: 'news',
    },
    publishedAt: '2026-11-01T00:00:00.000Z',
    editedAt: null,
    sensitive: false,
    nsfl: false,
    locked: false,
    featured: false,
    featuredLocal: false,
    deleted: false,
    removed: true,
    counts: { upvotes: 0, downvotes: 0, comments: 0 },
    myVote: 0,
  };
  return { view, body: null, gate: 'none', moderator };
}

const load = async (viewer: string, moderator: boolean) => {
  Object.assign(state, { viewer, moderator });
  return JSON.stringify(await loadPost({ data: { id: '019a0000-0000-7000-8000-000000000b05' } }));
};

describe('a removed post', () => {
  test('reaches a reader without its author', async () => {
    const text = await load('reader', false);
    for (const trace of [carol.id, carol.name, carol.displayName!, carol.handle, carol.apId, 'carol.png']) {
      expect([trace, text.includes(trace)]).toEqual([trace, false]);
    }
    expect(JSON.parse(text).avatars).toEqual({ community: { src: '/proxy?https://feddit.test/news.png', initial: 'N' }, author: null });
  });

  test('reaches its author and the moderators as before', async () => {
    for (const [viewer, moderator] of [
      [carol.id, false],
      ['reader', true],
    ] as const) {
      const text = await load(viewer, moderator);
      expect(text).toContain(carol.handle);
      // The avatars go through the image rule; the raw addresses stay out of the post.
      expect(JSON.parse(text).avatars.author).toEqual({ src: '/proxy?https://other.example/carol.png', initial: 'C' });
      expect(JSON.parse(text).post).toMatchObject({ authorIconUrl: null, communityIconUrl: null });
    }
  });
});
