import { type } from 'arktype';
import { Handle, Id } from './wire.ts';

// How one resource names another. Every operation that mentions a person or a community uses
// these, so a client reads them the same way everywhere.

/** A person: `local` is false for an account on another server. */
export const PersonRef = type({ id: Id, handle: Handle, 'displayName?': 'string', local: 'boolean' });
export type PersonRef = typeof PersonRef.infer;

/** A community: `local` is false for one hosted on another server. */
export const CommunityRef = type({ id: Id, handle: Handle, title: 'string', local: 'boolean' });
export type CommunityRef = typeof CommunityRef.infer;
