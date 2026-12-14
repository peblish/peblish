import type { CommunityPage } from '@peblish/core/communities/page';
import type { Profile } from '@peblish/core/profiles/read';
import { expect, test } from 'vitest';
import { createMarkdownRenderer } from '../../server/markdown.ts';
import { banHref } from './ban-href.ts';
import { communityCard, personCard } from './cards.ts';

// The cards' summaries from the page readers' answers: only the fields a card shows, pictures through
// the proxy rule with the avatar mark, and texts as plain excerpts.

const proxy = (url: string, _content?: unknown, options?: { avatar?: boolean }) =>
  `/media/proxy/${options?.avatar ? 'avatar' : 'full'}?url=${encodeURIComponent(url)}`;
const renderer = () => createMarkdownRenderer({ origin: 'https://feddit.test', remoteMedia: true, proxy });

const ref = (kind: 'Person' | 'Group', name: string, host: string | null) => ({
  id: `018f0000-0000-7000-8000-00000000000${kind === 'Group' ? 1 : 2}`,
  apId: `https://${host ?? 'feddit.test'}/ap/${name}`,
  kind,
  name,
  displayName: null,
  local: host === null,
  handle: host ? `${name}@${host}` : name,
});

const page = (extra: Partial<CommunityPage> = {}): CommunityPage => ({
  actor: ref('Group', 'lab', 'lemmy.test'),
  summaryHtml: '<p>The <strong>remote</strong> lab. <img src="https://img.example/x.png" alt="x"> <script>bad()</script></p>',
  summaryMd: null,
  sensitive: false,
  nsfl: false,
  postingRestrictedToMods: false,
  postingWarning: 'secret warning',
  subscribers: 38,
  discoverable: true,
  indexable: true,
  iconUrl: 'https://lemmy.test/pictrs/icon.png',
  bannerUrl: 'https://lemmy.test/pictrs/banner.png',
  languages: ['en'],
  rules: [{ position: 0, title: 'secret rule', bodyMd: null, bodyHtml: null }],
  postCount: 212,
  createdAt: '2023-06-02T00:00:00.000Z',
  fetchedAt: '2026-12-06T08:00:00.000Z',
  home: 'lemmy.test',
  moderators: ['kelp', 'limpet', 'one', 'two', 'three'].map((name) => ({
    actor: ref('Person', name, 'lemmy.test'),
    role: 'moderator' as const,
    state: 'fresh' as const,
    verifiedAt: null,
    since: '2026-01-01T00:00:00.000Z',
  })),
  followState: 'pending',
  banned: false,
  canPost: true,
  canModerate: false,
  ...extra,
});

test('a remote community: its handle at home, the icon as a small proxied copy, the sidebar as plain text, the first four moderators', async () => {
  const card = communityCard(page(), await renderer(), true);
  expect(card).toEqual({
    id: page().actor.id,
    handle: 'lab@lemmy.test',
    title: 'lab',
    local: false,
    iconSrc: `/media/proxy/avatar?url=${encodeURIComponent('https://lemmy.test/pictrs/icon.png')}`,
    initial: 'L',
    about: 'The remote lab.',
    subscribers: 38,
    posts: 212,
    createdAt: '2023-06-02T00:00:00.000Z',
    moderators: [
      { handle: 'kelp@lemmy.test', initial: 'K', href: '/u/kelp@lemmy.test' },
      { handle: 'limpet@lemmy.test', initial: 'L', href: '/u/limpet@lemmy.test' },
      { handle: 'one@lemmy.test', initial: 'O', href: '/u/one@lemmy.test' },
      { handle: 'two@lemmy.test', initial: 'T', href: '/u/two@lemmy.test' },
    ],
    follow: 'pending',
    banned: false,
    home: { host: 'lemmy.test', refreshedAt: '2026-12-06T08:00:00.000Z' },
    href: '/c/lab@lemmy.test',
  });
  // Nothing of the page the card does not show: no banner, rules, warning, raw addresses or HTML.
  const sent = JSON.stringify(card);
  for (const hidden of ['banner', 'secret', 'pictrs/icon.png"', '<', 'img.example']) expect(sent).not.toContain(hidden);
});

test('a local community signed out: its sidebar from Markdown, no join state, its handle at this server', async () => {
  const local = page({
    actor: { ...ref('Group', 'news', null), displayName: 'Local news' },
    summaryMd: 'News that **matters**, see [the rules](https://feddit.test/rules).',
    summaryHtml: null,
    iconUrl: null,
    home: 'feddit.test',
    fetchedAt: null,
  });
  expect(communityCard(local, await renderer(), false)).toMatchObject({
    handle: 'news@feddit.test',
    title: 'Local news',
    iconSrc: null,
    initial: 'L',
    about: 'News that matters, see the rules.',
    follow: null,
    home: null,
    href: '/c/news',
  });
  expect(communityCard({ ...local, summaryMd: null }, await renderer(), false).about).toBeNull();
});

const profile = (extra: Partial<Profile> = {}): Profile => ({
  actor: { ...ref('Person', 'pell', 'quay.test'), displayName: 'Pell Arden' },
  iconUrl: 'https://quay.test/avatar.png',
  bio: { kind: 'html', html: '<p>Harbour <em>pilot</em>.</p>', baseUrl: 'https://quay.test/ap/pell' },
  joinedAt: '2022-09-19T00:00:00.000Z',
  counts: { posts: 14, comments: 203 },
  badges: { admin: false, moderator: true, bot: false, you: false },
  home: { host: 'quay.test', refreshedAt: '2026-12-06T07:00:00.000Z' },
  state: 'live',
  blocked: null,
  moderatedCommunities: [ref('Group', 'secretmod', null)],
  indexable: true,
  ...extra,
});

const post = '018f0000-0000-7000-8000-0000000000aa';
const comment = '018f0000-0000-7000-8000-0000000000bb';
const moderated = { id: '018f0000-0000-7000-8000-000000000001', handle: 'news' };

test('a remote person: the bio as plain text, and no Ban for a viewer who does not moderate the row’s community', async () => {
  const card = personCard({ profile: profile(), moderated: null }, await renderer());
  expect(card).toEqual({
    id: profile().actor.id,
    handle: 'pell@quay.test',
    displayName: 'Pell Arden',
    local: false,
    iconSrc: `/media/proxy/avatar?url=${encodeURIComponent('https://quay.test/avatar.png')}`,
    initial: 'P',
    bio: 'Harbour pilot.',
    joinedAt: '2022-09-19T00:00:00.000Z',
    posts: 14,
    comments: 203,
    self: false,
    home: { host: 'quay.test', refreshedAt: '2026-12-06T07:00:00.000Z' },
    ban: null,
    href: '/u/pell@quay.test',
  });
  expect(JSON.stringify(card)).not.toContain('secretmod');
});

test('Ban: the row’s community for its moderator only, and the ban form on the post’s page or the comment’s', async () => {
  const md = await renderer();
  expect(personCard({ profile: profile(), moderated }, md).ban).toEqual({ community: 'news' });
  const own = profile({ badges: { admin: false, moderator: true, bot: false, you: true } });
  expect(personCard({ profile: own, moderated }, md)).toMatchObject({ ban: null, self: true });
  const bot = profile({ actor: { ...profile().actor, kind: 'Service' } });
  expect(personCard({ profile: bot, moderated }, md).ban).toBeNull();
  const id = profile().actor.id;
  expect(banHref({ post }, id)).toBe(`/post/${post}?modFor=ban%3A${id}#mod-ban-${post}`);
  expect(banHref({ post, comment }, id)).toBe(`/post/${post}/comments/${comment}?modFor=ban%3A${id}#mod-ban-${comment}`);
});
