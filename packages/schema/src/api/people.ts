import { type } from 'arktype';
import { Body } from './posts.ts';
import { CommunityRef, PersonRef } from './refs.ts';
import { listQuery, nsfwQuery, Timestamp } from './wire.ts';

// People as the read operations answer them (posts.ts states the rules for absent values).

/** A profile (GET /people/{id}, /people/lookup). A deleted account keeps its name and loses the rest. */
export const Person = PersonRef.merge({
  apId: 'string',
  /** An absolute address as the site serves it; left out where it would load none. */
  'avatar?': 'string',
  'bio?': Body,
  joinedAt: Timestamp,
  postCount: 'number.integer >= 0',
  commentCount: 'number.integer >= 0',
  admin: 'boolean',
  moderator: 'boolean',
  bot: 'boolean',
  deleted: 'boolean',
  /** When this server last refreshed a remote person's copy. */
  'refreshedAt?': Timestamp,
  /** Communities the person moderates on this server that the caller is shown (the profile lists a few). */
  moderates: CommunityRef.array(),
});
export type Person = typeof Person.infer;

/** A person's posts or comments: newest first, or by score. */
export const ActivityQuery = type({ '+': 'reject', ...listQuery, 'sort?': "'new' | 'top'", ...nsfwQuery });
