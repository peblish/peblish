import { type } from 'arktype';
import { PersonRef } from './refs.ts';
import { Id, listQuery, Page, Timestamp } from './wire.ts';

// The moderation API (/api/v1/mod/...): what a moderator sends and gets back. Core decides who
// may act; these shapes only bound the input, so nothing core would throw on gets that far.

/** The most a reason may hold (core's ModInput). */
export const reasonMax = 10_000;
/** The most a report note or a removal's explanation may hold (core's reports). */
export const noteMax = 2000;

const optional = {
  /** Shown in the public modlog (true when absent); false keeps it to staff and the person concerned. */
  'public?': 'boolean',
} as const;

/** An action that may say why: restore, lock, unlock, feature, unfeature, unban, appointing or removing a moderator. */
export const ModNote = type({ '+': 'reject', 'reason?': `string <= ${reasonMax}`, ...optional });

/** An action that must say why: remove a post or comment. Core refuses a blank reason (reason.required). */
export const ModReason = type({ '+': 'reject', reason: `0 < string <= ${reasonMax}`, ...optional });

/** A community ban: the reason, when it ends (absent or null: never; it must be in the future), and whether their content there goes too. */
export const BanBody = type({
  '+': 'reject',
  reason: `0 < string <= ${reasonMax}`,
  'expiresAt?': Timestamp.or('null'),
  'removeContent?': 'boolean',
  ...optional,
});

/** What an action wrote: its modlog entry. */
export const ModAction = type({ modlogId: Id });

export const IdParams = type({ '+': 'reject', id: Id });
export const CommunityPersonParams = type({ '+': 'reject', id: Id, personId: Id });

/** One ban in force. */
export const CommunityBan = type({
  person: PersonRef,
  reason: 'string | null',
  expiresAt: Timestamp.or('null'),
  createdAt: Timestamp,
  bannedBy: PersonRef.or('null'),
});
export const CommunityBanPage = Page(CommunityBan);
export const CommunityBansQuery = type({ '+': 'reject', ...listQuery });
