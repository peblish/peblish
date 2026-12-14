import { type } from 'arktype';
import { PersonRef } from './refs.ts';
import { Id, Page, Timestamp } from './wire.ts';

// /api/v1/admin/bans: the site bans in force, the person a ban would take, and ban and unban.

export const SiteBan = type({
  person: PersonRef,
  reason: 'string | null',
  bannedBy: PersonRef.or('null'),
  /** Banned here, or a ban another server sent. */
  source: "'local' | 'remote'",
  removeContent: 'boolean',
  createdAt: Timestamp,
  /** Null for a permanent ban. */
  expiresAt: Timestamp.or('null'),
});

/** A page of the site bans in force, newest first. */
export const SiteBanList = Page(SiteBan);

export const BanCandidateQuery = type({ '+': 'reject', handle: '0 < string <= 300' });

/** The person (or bot) a handle names, what a ban that removes their content would remove, and whether a ban is in force. */
export const BanCandidate = type({
  person: PersonRef,
  counts: { posts: 'number.integer >= 0', comments: 'number.integer >= 0' },
  banned: 'boolean',
});

export const SiteBanBody = type({
  '+': 'reject',
  person: Id,
  /** Required, as the ban form requires it. */
  reason: type(/\S/).and('string <= 10000'),
  /** Show the entry in the public modlog; off unless asked, as on the form. */
  'public?': 'boolean',
  /** In the future; null or absent for a permanent ban. */
  'expiresAt?': Timestamp.or('null'),
  /** Also remove the person's posts and comments. */
  'removeContent?': 'boolean',
});

export const SiteBanParams = type({ '+': 'reject', person: Id });

/** Lifting a site ban: an optional reason, kept out of the address as the moderator unban keeps it; a request without a body is valid. */
export const SiteUnbanBody = type({ '+': 'reject', 'reason?': 'string <= 2000', 'public?': 'boolean' });
