import { type } from 'arktype';
import { Id, listQuery, nsfwQuery, Timestamp } from './wire.ts';

// The public modlog (GET /modlog), as a member with no moderator or admin standing reads it: the
// public rows, and the private ones about the caller. Newest first. posts.ts states the rules
// for absent values.

/**
 * Who a row names. Not a PersonRef or CommunityRef: a row outlives what it names, so the id goes
 * once the actor is purged and the handle is then read from its old address.
 */
export const ModlogActor = type({ 'id?': Id, handle: 'string', local: 'boolean' });

/** What an action was taken on. `text` is a post's title or a comment's excerpt, when the caller is shown it. */
export const ModlogTarget = type({
  kind: "'post' | 'comment' | 'person' | 'community' | 'instance'",
  /** A post's, comment's, person's or community's id while it is held here. */
  'id?': Id,
  /** A comment's post. */
  'postId?': Id,
  'apId?': 'string',
  'text?': 'string',
  /** A post's or comment's author. */
  'author?': ModlogActor,
  /** The person or community acted on. */
  'actor?': ModlogActor,
  /** The instance acted on. */
  'host?': 'string',
});

export const ModlogEntry = type({
  id: Id,
  /** mod.remove, mod.ban, community.update, ... */
  action: 'string',
  createdAt: Timestamp,
  /** False for a private row about the caller. */
  public: 'boolean',
  'reason?': 'string',
  /** The row has a reason this server does not repeat: it came from an instance not marked trusted. */
  reasonWithheld: 'boolean',
  /** Another instance took the action. */
  relayed: 'boolean',
  'moderator?': ModlogActor,
  'community?': ModlogActor,
  'target?': ModlogTarget,
  /** A ban's end; a ban without one is permanent. */
  'expiresAt?': Timestamp,
  /** A ban that removed the person's content too, and how much. */
  'removeContent?': 'boolean',
  'removedPosts?': 'number.integer >= 0',
  'removedComments?': 'number.integer >= 0',
});

/** The modlog page's filters: one row, one community, one group of actions, only what other instances did. */
export const ModlogQuery = type({
  '+': 'reject',
  ...listQuery,
  /** One row by id, as a notice's statement of reasons links it. */
  'entry?': Id,
  'community?': Id,
  'action?': "'removals' | 'bans' | 'locks' | 'community' | 'site'",
  'remote?': 'boolean',
  ...nsfwQuery,
});
