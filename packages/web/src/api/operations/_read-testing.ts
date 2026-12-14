import type { ActorRef, CommentView, PostView } from '@peblish/schema/views';
import type { MarkdownRenderer } from '../../server/markdown.ts';

// For the read operations' tests only: core's views as fixtures, and the site stubs each test
// file mocks in (vi.mock factories import this file).

export const handles = {
  localHandles: async () => ({
    origin: 'https://feddit.test',
    host: 'feddit.test',
    handle: (name: string) => ({ name, handle: `${name}@feddit.test` }),
  }),
};

/** The pages' renderer, stubbed: Markdown becomes a paragraph, a remote picture a proxy path. */
export const renderer: MarkdownRenderer = {
  render: (source) => ({ html: `<p>${source}</p>`, excerpt: source }) as ReturnType<MarkdownRenderer['render']>,
  sanitize: (html) => ({ html, excerpt: html }) as ReturnType<MarkdownRenderer['sanitize']>,
  image: (url) =>
    url ? (url.startsWith('https://feddit.test/') ? new URL(url).pathname : `/media/proxy/x/${encodeURIComponent(url)}`) : null,
};
export const markdown = { createMarkdownRenderer: async () => renderer, siteMarkdown: async () => ({ origin: 'https://feddit.test' }) };

export const mira: ActorRef = {
  id: '019a0000-0000-7000-8000-0000000000a2',
  apId: 'https://feddit.test/u/mira',
  kind: 'Person',
  name: 'mira',
  displayName: null,
  local: true,
  handle: 'mira',
};

export const remotePerson: ActorRef = {
  id: '019a0000-0000-7000-8000-0000000000b1',
  apId: 'https://lemmy.example/u/oak',
  kind: 'Person',
  name: 'oak',
  displayName: 'Oak',
  local: false,
  handle: 'oak@lemmy.example',
};

export const tea: ActorRef = {
  id: '019a0000-0000-7000-8000-0000000000d1',
  apId: 'https://feddit.test/c/tea',
  kind: 'Group',
  name: 'tea',
  displayName: 'Tea',
  local: true,
  handle: 'tea',
};

export const postId = '019a0000-0000-7000-8000-0000000000e1';
export const commentId = '019a0000-0000-7000-8000-0000000000f1';

export const postView = (over: Partial<PostView> = {}): PostView => ({
  id: postId,
  apId: `https://feddit.test/post/${postId}`,
  title: 'Green tea',
  url: 'https://images.example/leaf.png',
  urlContentType: 'image/png',
  thumbnailUrl: null,
  contentHtml: null,
  excerpt: 'Steep it short.',
  author: remotePerson,
  authorIconUrl: null,
  authorBadge: null,
  community: tea,
  communityIconUrl: null,
  publishedAt: '2026-12-01T10:00:00.000Z',
  editedAt: null,
  sensitive: false,
  nsfl: false,
  locked: false,
  featured: false,
  featuredLocal: false,
  deleted: false,
  removed: false,
  counts: { upvotes: 3, downvotes: 1, comments: 2 },
  myVote: 1,
  permalink: `https://feddit.test/post/${postId}`,
  saved: false,
  watching: false,
  ...over,
});

export const commentView = (over: Partial<CommentView> = {}): CommentView => ({
  id: commentId,
  apId: `https://feddit.test/comment/${commentId}`,
  postId,
  parentId: null,
  depth: 0,
  contentHtml: null,
  author: mira,
  authorBadge: 'moderator',
  publishedAt: '2026-12-01T11:00:00.000Z',
  editedAt: null,
  deleted: false,
  removed: false,
  counts: { upvotes: 1, downvotes: 0, comments: 0 },
  myVote: 0,
  permalink: `https://feddit.test/post/${postId}/comments/${commentId}`,
  isNew: false,
  ...over,
});
