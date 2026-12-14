import { type } from 'arktype';
import { CommunityRef, PersonRef } from './refs.ts';
import { Id } from './wire.ts';

// Looking something up on another server by its address (POST /resolve), as the website's
// resolve form does: a handle (!community@host, @person@host, name@host) or an https link.

export const ResolveBody = type({ '+': 'reject', q: '0 < string <= 500' });

/** What the address names, now held here: a reference in the read shapes (GET /communities/{id}, /people/{id}, /posts/{id}). */
export const Resolved = type({ kind: "'community'", community: CommunityRef })
  .or({ kind: "'person'", person: PersonRef })
  .or({ kind: "'post'", postId: Id })
  .or({ kind: "'comment'", postId: Id, commentId: Id });
export type Resolved = typeof Resolved.infer;
