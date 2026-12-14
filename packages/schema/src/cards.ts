import type { Uuid } from './ids.ts';

// The hover cards' summaries (a community's and a person's name in a feed row or a comment's head):
// what a card shows, made on the server from the page readers for the same viewer, so a card never
// says more than the page would. Pictures are already through the image proxy rule and texts are
// plain-text excerpts; nothing here is HTML or a raw remote address.

/** A remote actor's home server, and when this copy was last fetched from it (null when never). */
export type CardHome = { host: string; refreshedAt: string | null };

export type CommunityCard = {
  id: Uuid;
  /** The full handle, name@home, without the `!`. */
  handle: string;
  /** The display name, or the name. */
  title: string;
  local: boolean;
  /** The icon, through the renderer's image rule with the avatar mark; null shows `initial`. */
  iconSrc: string | null;
  initial: string;
  /** The sidebar as a plain-text excerpt. */
  about: string | null;
  /** Subscribers and posts held here (a remote community's are this server's copy). */
  subscribers: number;
  posts: number;
  createdAt: string;
  /** The first few moderators, as the page lists them, each with their profile's address. */
  moderators: { handle: string; initial: string; href: string }[];
  /** The viewer's join state; null when signed out. */
  follow: 'none' | 'pending' | 'accepted' | null;
  /** The viewer is banned from the community: no Join, as on the page. */
  banned: boolean;
  /** A remote community's home; null for a local one. */
  home: CardHome | null;
  href: string;
};

export type PersonCard = {
  id: Uuid;
  /** The handle as the rows show it, without the `@`: name for a local person, name@home for a remote one. */
  handle: string;
  displayName: string;
  local: boolean;
  iconSrc: string | null;
  initial: string;
  /** The bio as a plain-text excerpt. */
  bio: string | null;
  joinedAt: string;
  posts: number;
  comments: number;
  /** The card is the viewer's own: no Report or Block. */
  self: boolean;
  /** A remote person's home; null for a local one. */
  home: CardHome | null;
  /**
   * The row's community, only when the viewer moderates it and may ban this person there; the card links to the
   * ban form of the post or comment it was opened from. (The Mod badge is the row's own.)
   */
  ban: { community: string } | null;
  href: string;
};
