import { type } from 'arktype';
import { Post } from './posts.ts';
import { CommunityRef, PersonRef } from './refs.ts';
import { Handle, Id, listQuery, nsfwQuery, Timestamp } from './wire.ts';

// The calling account's own data (/account/...): what it follows, saves, blocks and pins, and its
// profile's text. Every path names only the thing acted on; the account is always the token's.

/** The account itself: its profile text and two yes-or-no facts. Never its email address, nor anything about how it signs in. */
export const Account = type({
  id: Id,
  handle: Handle,
  'displayName?': 'string',
  /** Markdown, as the profile form edits it. */
  'bio?': 'string',
  joinedAt: Timestamp,
  emailVerified: 'boolean',
  /** Whether the account declared it is 16 or older, which opens content flagged sensitive or NSFL. */
  ageDeclared: 'boolean',
});

/**
 * An edit of the profile's text (PATCH /account/profile): a key that is sent replaces the stored
 * value, empty or null clears it, one left out stays. Trimmed first, then held to 100 characters
 * (displayName) or 2,000 (bio, Markdown).
 */
export const ProfileEdit = type({
  '+': 'reject',
  'displayName?': type('string <= 2000').or('null'),
  'bio?': type('string <= 20000').or('null'),
});

/** The thing an account action names: a community, a post or a person, by id. */
export const TargetParams = type({ '+': 'reject', id: Id });

/** An instance by its host, as GET /instances lists it (lower case, with a port when not the default). */
export const HostParams = type({
  '+': 'reject',
  host: type(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/)
    .and('string <= 253')
    .describe('a host name, lower case'),
});

/** A follow's state: pending until a remote community accepts it. */
export const FollowState = type("'pending' | 'accepted'");
export const Follow = type({ state: FollowState });

export const FollowedCommunity = type({ community: CommunityRef, state: FollowState, followedAt: Timestamp });

export const ModeratedCommunity = type({ community: CommunityRef, role: "'owner' | 'moderator'", since: Timestamp });

export const SavedPost = type({ post: Post, savedAt: Timestamp });
export const SavedQuery = type({ '+': 'reject', ...listQuery, ...nsfwQuery });

export const BlockedPerson = type({ person: PersonRef, blockedAt: Timestamp });
export const BlockedCommunity = type({ community: CommunityRef, blockedAt: Timestamp });
/** A blocked instance, with what the block hides: the people and communities held here from it. */
export const BlockedInstance = type({
  host: 'string',
  blockedAt: Timestamp,
  people: 'number.integer >= 0',
  communities: 'number.integer >= 0',
});

/** A pinned community at its place in the sidebar's order, counting from 0. */
export const PinnedCommunity = type({ community: CommunityRef, position: 'number.integer >= 0' });
/** One place up or down from the order as it stands when the move runs. */
export const PinMove = type({ '+': 'reject', direction: "'up' | 'down'" });
/** A move's answer: the pin's new place and the whole order as committed (community ids). */
export const PinOrder = type({ position: 'number.integer >= 0', order: Id.array() });
