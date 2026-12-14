import type { CommunityPage } from '@peblish/core/communities/page';
import type { Profile } from '@peblish/core/profiles/read';
import type { CommunityCard, PersonCard } from '@peblish/schema/cards';
import { avatarInitial } from '@peblish/ui/components/avatar-initial.ts';
import { neutraliseBidi } from '@peblish/ui/components/handle';
import type { MarkdownRenderer } from '../../server/markdown.ts';
import { communityPath, userPath } from '../../shell/paths.ts';

// The hover cards' summaries from what the page readers returned (core communities/card.ts and
// profiles/card.ts), field by field: nothing of the reader's result is spread, so nothing a card
// does not show reaches the browser. Pictures go through the renderer's image rule with the avatar
// mark, as a feed row's do (routes/index/-feed/items.ts), and texts are the renderer's plain-text
// excerpt, never HTML.

/** As many characters of a sidebar or a bio as the card's three lines can show, and a little more. */
export const cardExcerptLength = 200;

/** How many moderators a community card lists. */
export const cardModerators = 4;

type Renderer = Pick<MarkdownRenderer, 'render' | 'sanitize' | 'image'>;

/** The initial an avatar shows without a picture, as the feed rows make it. */
const initialOf = (name: string) => avatarInitial(neutraliseBidi(name, ''), '?');

export function communityCard(page: CommunityPage, renderer: Renderer, signedIn: boolean): CommunityCard {
  const { actor } = page;
  const content = { kind: 'actor', id: actor.id, apId: actor.apId } as const;
  const about = page.summaryMd
    ? renderer.render(page.summaryMd, { content, excerptLength: cardExcerptLength }).excerpt
    : page.summaryHtml
      ? renderer.sanitize(page.summaryHtml, { baseUrl: actor.apId, content, excerptLength: cardExcerptLength }).excerpt
      : '';
  const title = actor.displayName || actor.name;
  return {
    id: actor.id,
    handle: `${actor.name}@${page.home}`,
    title,
    local: actor.local,
    iconSrc: renderer.image(page.iconUrl, content, { avatar: true }),
    initial: initialOf(title),
    about: about || null,
    subscribers: page.subscribers,
    posts: page.postCount,
    createdAt: page.createdAt,
    moderators: page.moderators.slice(0, cardModerators).map(({ actor: person }) => ({
      handle: person.handle,
      initial: initialOf(person.displayName || person.name),
      href: userPath(person),
    })),
    follow: signedIn ? page.followState : null,
    banned: page.banned,
    home: actor.local ? null : { host: page.home, refreshedAt: page.fetchedAt },
    href: communityPath(actor),
  };
}

export function personCard(
  { profile, moderated }: { profile: Profile; moderated: { handle: string } | null },
  renderer: Renderer,
): PersonCard {
  const { actor } = profile;
  const content = { kind: 'actor', id: actor.id, apId: actor.apId } as const;
  const bio =
    profile.bio?.kind === 'markdown'
      ? renderer.render(profile.bio.source, { content, excerptLength: cardExcerptLength }).excerpt
      : profile.bio
        ? renderer.sanitize(profile.bio.html, { baseUrl: profile.bio.baseUrl, content, excerptLength: cardExcerptLength }).excerpt
        : '';
  const displayName = actor.displayName || actor.name;
  const self = profile.badges.you;
  const ban = moderated && !self && actor.kind === 'Person' ? { community: moderated.handle } : null;
  return {
    id: actor.id,
    handle: actor.handle,
    displayName,
    local: actor.local,
    iconSrc: renderer.image(profile.iconUrl, content, { avatar: true }),
    initial: initialOf(displayName),
    bio: bio || null,
    joinedAt: profile.joinedAt,
    posts: profile.counts.posts,
    comments: profile.counts.comments,
    self,
    home: profile.home && { host: profile.home.host, refreshedAt: profile.home.refreshedAt },
    ban,
    href: userPath(actor),
  };
}
