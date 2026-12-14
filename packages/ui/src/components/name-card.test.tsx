import type { CommunityCard, PersonCard } from '@peblish/schema/cards';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Link } from './link.tsx';
import { NameCard, NameCardsContext, type NameCards } from './name-card.tsx';
import { CommunityCardBody, NameCardMenu, PersonCardBody } from './name-card-body.tsx';
import { NameCardMessage, NameCardSkeleton } from './name-card-skeleton.tsx';

// The hover cards' pieces as the server and the first render draw them; opening, the delays, Escape and
// the pointer's way onto a card run in the browser (e2e/feeds/name-cards.spec.ts).

const cards: NameCards = { label: (target) => `About ${target.handle}`, Card: () => 'card' };
const link = (
  <Link className="pb-post__author" href="/u/jun">
    @jun
  </Link>
);

test('a name renders as its plain link on the server, with or without cards on the page, and with an empty label', () => {
  const plain = renderToStaticMarkup(link);
  const target = { kind: 'person', handle: 'jun', post: '018f0000-0000-7000-8000-000000000001' } as const;
  expect(renderToStaticMarkup(<NameCard target={target}>{link}</NameCard>)).toBe(plain);
  const withCards = renderToStaticMarkup(
    <NameCardsContext value={cards}>
      <NameCard target={target}>{link}</NameCard>
    </NameCardsContext>,
  );
  expect(withCards).toBe(plain);
  expect(withCards).not.toContain('aria-haspopup');
  const unnamed = renderToStaticMarkup(
    <NameCardsContext value={{ ...cards, label: () => '  ' }}>
      <NameCard target={target}>{link}</NameCard>
    </NameCardsContext>,
  );
  expect(unnamed).toBe(plain);
});

const community: CommunityCard = {
  id: '018f0000-0000-7000-8000-000000000001',
  handle: 'tidepools@shore.example',
  title: 'Tide Pools',
  local: false,
  iconSrc: null,
  initial: 'T',
  about: 'Rock pools, low tides and the small things living in them.',
  subscribers: 38,
  posts: 212,
  createdAt: '2023-06-02T00:00:00.000Z',
  moderators: [
    { handle: 'limpet@shore.example', initial: 'L', href: '/u/limpet@shore.example' },
    { handle: 'kelp@shore.example', initial: 'K', href: '/u/kelp@shore.example' },
  ],
  follow: null,
  banned: false,
  home: { host: 'shore.example', refreshedAt: '2026-12-06T08:00:00.000Z' },
  href: '/c/tidepools@shore.example',
};
const communityLabels = {
  subscribers: 'Subscribers here',
  posts: 'Posts held locally',
  created: 'Created',
  moderators: 'Moderators',
  signIn: 'Sign in to join',
};
const facts = { subscribers: '38', posts: '212', created: '2 Jun 2023' };

test('a community card signed out: name, handle, About, the counts, the moderators, the note and Sign in to join as a button-styled link', () => {
  const html = renderToStaticMarkup(
    <CommunityCardBody
      card={community}
      labels={communityLabels}
      facts={facts}
      note="shore.example · local copy refreshed 2h ago"
      signInHref="/auth/sign-in?redirect=%2Fall"
    />,
  );
  for (const text of [
    'Tide Pools',
    '!tidepools',
    '@shore.example',
    'Rock pools',
    'Subscribers here',
    '212',
    '2 Jun 2023',
    'Moderators',
    'local copy refreshed',
  ])
    expect(html).toContain(text);
  // The picture, name and handle are one link to the community, named by the name and handle.
  expect(html).toMatch(
    /<a [^>]*aria-label="Tide Pools !tidepools@shore.example"[^>]*href="\/c\/tidepools@shore.example"[^>]*>.*Tide Pools.*!tidepools.*<\/a>/,
  );
  // Each moderator's picture links to their profile, named by the handle (the tooltip shows it on hover and focus).
  const moderators = [...html.matchAll(/<a [^>]*class="muxui-link pb-name-card__mod[^"]*"[^>]*>/g)].map(([tag]) => tag);
  expect(moderators).toHaveLength(2);
  expect(moderators[0]).toContain('aria-label="@limpet@shore.example"');
  expect(moderators[0]).toContain('href="/u/limpet@shore.example"');
  expect(html).not.toContain('title=');
  const signIn = /<a [^>]*>/.exec(html.slice(html.indexOf('pb-name-card__foot')))?.[0];
  expect(signIn).toContain('href="/auth/sign-in?redirect=%2Fall"');
  expect(signIn).toContain('class="muxui-link muxui-button pb-button-link"');
  expect(html).toContain('Sign in to join');
  // Along the foot, after the note: the card's last link.
  expect(html.indexOf('pb-name-card__foot')).toBeGreaterThan(html.indexOf('local copy refreshed'));
  expect(html.lastIndexOf('<a ')).toBe(html.indexOf('<a ', html.indexOf('pb-name-card__foot')));
  // Signed out there is no menu.
  expect(html).not.toContain('muxui-menu__root');
});

test('a community card signed in: the menu across from the picture, Join along the foot, no sign-in way; banned, no foot', () => {
  const menu = (
    <NameCardMenu
      kind="community"
      labels={{
        more: 'More actions',
        list: 'Community actions',
        copy: 'Copy link',
        report: 'Report',
        block: 'Block community',
        modTools: 'Mod tools',
      }}
      onCopy={() => undefined}
    />
  );
  const html = renderToStaticMarkup(
    <CommunityCardBody
      card={{ ...community, follow: 'none' }}
      labels={communityLabels}
      facts={facts}
      join={<span>JOIN</span>}
      menu={menu}
    />,
  );
  expect(html).toMatch(
    /pb-name-card__actions"><div class="muxui-menu__root"><button [^>]*aria-label="More actions"[^>]*>.*?<\/button><\/div><\/div><\/div>/,
  );
  expect(html).toMatch(/pb-name-card__mods.*pb-name-card__foot"><span>JOIN<\/span><\/div><\/div>$/);
  expect(html.match(/JOIN/g)).toHaveLength(1);
  expect(html).not.toContain('Sign in to join');
  // A banned viewer gets no Join (the page passes false), and the card keeps no empty foot.
  const banned = renderToStaticMarkup(
    <CommunityCardBody card={{ ...community, banned: true }} labels={communityLabels} facts={facts} join={false} menu={menu} />,
  );
  expect(banned).not.toContain('pb-name-card__foot');
});

const person: PersonCard = {
  id: '018f0000-0000-7000-8000-000000000002',
  handle: 'juniper',
  displayName: 'Juniper Vale',
  local: true,
  iconSrc: null,
  initial: 'J',
  bio: 'Rides night trains and writes about them badly.',
  joinedAt: '2025-02-04T00:00:00.000Z',
  posts: 86,
  comments: 1240,
  self: false,
  home: null,
  ban: null,
  href: '/u/juniper',
};
const personLabels = { moderator: 'Mod', joined: 'Joined', posts: 'Posts', comments: 'Comments', home: 'Home' };
const personFacts = { joined: '4 Feb 2025', posts: '86', comments: '1,240' };

test('a person card: name with the Mod badge, handle, bio and counts; signed in, only the menu across from the header link', () => {
  const out = renderToStaticMarkup(<PersonCardBody card={person} labels={personLabels} facts={personFacts} moderator />);
  for (const text of ['Juniper Vale', 'Mod', '@juniper', 'Rides night trains', 'Joined', '1,240']) expect(out).toContain(text);
  expect(out).toMatch(/<a [^>]*aria-label="Juniper Vale @juniper"[^>]*href="\/u\/juniper"[^>]*>.*Juniper Vale.*@juniper.*<\/a>/);
  expect(out).not.toContain('pb-name-card__actions');
  const signedIn = renderToStaticMarkup(
    <PersonCardBody card={person} labels={personLabels} facts={personFacts} menu={<span>MENU</span>} />,
  );
  expect(signedIn).toContain('<div class="pb-name-card__actions"><span>MENU</span></div>');
  expect(signedIn).not.toContain('pb-button-link');
  expect(signedIn.match(/<a /g)).toHaveLength(1);
  const remote = renderToStaticMarkup(
    <PersonCardBody
      card={{ ...person, home: { host: 'quay.example', refreshedAt: null } }}
      labels={personLabels}
      facts={personFacts}
      home="quay.example, copy refreshed 5h"
      note="Counts are what this server holds."
    />,
  );
  expect(remote).toContain('quay.example, copy refreshed 5h');
  expect(remote).toContain('Counts are what this server holds.');
  expect(remote).not.toContain('pb-badge');
});

test('the skeleton is still shapes with one status, never the sweeping Skeleton root; a message offers Retry only after a failure', () => {
  const skeleton = renderToStaticMarkup(<NameCardSkeleton label="Loading the community" />);
  expect(skeleton).toContain('role="status"');
  expect(skeleton).toContain('Loading the community');
  expect(skeleton).toContain('muxui-skeleton__circle');
  expect(skeleton).not.toMatch(/class="muxui-skeleton[ "]/);
  // A person's: the "…" across from the picture when signed in, and no foot.
  expect(skeleton).toContain('pb-name-card__sk-more');
  expect(skeleton).not.toContain('pb-name-card__sk-foot');
  expect(renderToStaticMarkup(<NameCardSkeleton label="Loading" actions={false} />)).not.toContain('pb-name-card__sk-more');
  // A community's: the "…" when signed in too, and Join's bar along the foot either way.
  const community = renderToStaticMarkup(<NameCardSkeleton label="Loading" kind="community" />);
  expect(community).toContain('pb-name-card__sk-more');
  expect(community).toMatch(/pb-name-card__sk-foot[^>]*><\/span><\/div><\/div>$/);
  const signedOut = renderToStaticMarkup(<NameCardSkeleton label="Loading" kind="community" actions={false} />);
  expect(signedOut).not.toContain('pb-name-card__sk-more');
  expect(signedOut).toContain('pb-name-card__sk-foot');
  expect(renderToStaticMarkup(<NameCardMessage text="Not available" />)).not.toContain('<button');
  expect(
    renderToStaticMarkup(<NameCardMessage text="Could not load" retry={{ label: 'Try again', onRetry: () => undefined }} />),
  ).toContain('Try again');
});
