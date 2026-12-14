import { type } from 'arktype';
import { Handle, Id, listQuery, Page, Timestamp } from './wire.ts';

// The modlog as a moderator sees it (/api/v1/mod/modlog): the communities they moderate,
// private entries included.

/** Someone the log names; `id` is null once the account is gone, and the handle stays. */
const Named = type({ id: Id.or('null'), handle: Handle, local: 'boolean' });

const Target = type({ kind: "'post'", postId: Id.or('null'), label: 'string | null', author: Named.or('null') })
  .or({ kind: "'comment'", commentId: Id.or('null'), postId: Id.or('null'), label: 'string | null', author: Named.or('null') })
  .or({ kind: "'person'", person: Named })
  .or({ kind: "'community'", community: Named })
  .or({ kind: "'instance'", host: 'string' });

export const ModlogGroup = type("'removals' | 'bans' | 'locks' | 'community'");

export const ModModlogQuery = type({
  '+': 'reject',
  ...listQuery,
  /** One community the caller moderates; all of them when absent. */
  'communityId?': Id,
  /** One group of actions. */
  'group?': ModlogGroup,
});

export const ModModlogEntry = type({
  id: Id,
  /** Such as `mod.remove`, `mod.ban`, `community.set_moderator`. */
  action: 'string',
  createdAt: Timestamp,
  /** Shown in the public modlog. */
  public: 'boolean',
  reason: 'string | null',
  /** Taken by a moderator on another server. */
  relayed: 'boolean',
  moderator: Named.or('null'),
  community: Named.or('null'),
  target: Target.or('null'),
  /** Bans: when it ends (null: never), and whether their content went too. */
  'expiresAt?': Timestamp.or('null'),
  'removeContent?': 'boolean',
  'removedPosts?': 'number.integer',
  'removedComments?': 'number.integer',
});
export const ModModlogPage = Page(ModModlogEntry);
