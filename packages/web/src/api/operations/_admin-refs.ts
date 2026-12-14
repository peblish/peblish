import type { CommunityRef, PersonRef } from '@peblish/schema/api/refs';
import type { ActorRef } from '@peblish/schema/views';

// How the admin operations name the people and communities core's reads return. Core writes a
// local actor's handle as its bare name; the API always writes name@host.

export const personRef = (actor: ActorRef, host: string): PersonRef => ({
  id: actor.id,
  handle: actor.local ? `${actor.name}@${host}` : actor.handle,
  ...(actor.displayName ? { displayName: actor.displayName } : {}),
  local: actor.local,
});

export const communityRef = (actor: ActorRef, host: string): CommunityRef => ({
  id: actor.id,
  handle: actor.local ? `${actor.name}@${host}` : actor.handle,
  title: actor.displayName || actor.name,
  local: actor.local,
});

/** A local name as a handle; null stays null. */
export const localHandle = (name: string | null, host: string): string | null => (name === null ? null : `${name}@${host}`);
