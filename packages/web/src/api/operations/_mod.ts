import { localHandles } from '@peblish/core/identity/handles';
import { isInstantText } from '@peblish/core/modlog/instant';
import { ModerationInput } from '@peblish/core/moderation/input';
import type { ActorLabel } from '@peblish/core/modlog/describe';
import type { CommunityRef, PersonRef } from '@peblish/schema/api/refs';
import { IsoDate, Uuid } from '@peblish/schema/ids';
import type { ActorRef } from '@peblish/schema/views';
import { type } from 'arktype';
import { decodeCursor } from '../list.ts';
import { refuse } from '../problem.ts';
import { checkedBy } from './_write-input.ts';

// Helpers of the moderation operations (mod-*.ts).

/**
 * Core's ModInput from an action's body, held to core's ModerationInput, so a reason the database
 * cannot store is a 422 on body.reason. A blank reason goes as null: core refuses it where one is
 * needed (reason.required).
 */
export const modInput = (body: { reason?: string; public?: boolean }) =>
  checkedBy(ModerationInput, { reason: body.reason?.trim() || null, ...(body.public !== undefined && { public: body.public }) });

/** The least time a ban may run, so it cannot have ended by the time core writes it. */
const shortestBan = 60_000;

/**
 * A ban's end as core takes it, or a 422 on body.expiresAt for a time that is not one (a day
 * the month lacks would roll over into the next) or is not ahead.
 */
export function banEnd(expiresAt: string | null | undefined): string | null {
  if (expiresAt === undefined || expiresAt === null) return null;
  const at = Date.parse(expiresAt);
  const real = IsoDate.allows(expiresAt) && !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === expiresAt.slice(0, 10);
  if (!real || at < Date.now() + shortestBan)
    refuse('form.invalid', { errors: [{ path: 'body.expiresAt', message: 'must be a time at least a minute from now' }] });
  return expiresAt;
}

/** A list position: the last row's time as Postgres prints it (core keeps the microseconds) and its id. */
const Position = type({ at: '0 < string <= 40', id: Uuid });

/**
 * The position a list cursor carries, null without one. A cursor that is not one, or whose time
 * names no real instant (core/modlog/instant.ts), is a 422 on query.cursor before it reaches a query.
 */
export function positionOf(cursor: string | undefined): { at: string; id: Uuid } | null {
  const position = decodeCursor(Position, cursor);
  if (position && !isInstantText(position.at))
    refuse('form.invalid', { errors: [{ path: 'query.cursor', message: 'must be a cursor from an earlier page' }] });
  return position;
}

/** Turns core's actor refs and modlog labels into the API's, whose handles always carry the host. */
export async function refMaker() {
  const { host } = await localHandles();
  const handleOf = (ref: { handle: string; local: boolean }) => (ref.local ? `${ref.handle}@${host}` : ref.handle);
  return {
    person: (ref: ActorRef): PersonRef => ({
      id: ref.id,
      handle: handleOf(ref),
      ...(ref.displayName && { displayName: ref.displayName }),
      local: ref.local,
    }),
    community: (ref: ActorRef): CommunityRef => ({
      id: ref.id,
      handle: handleOf(ref),
      title: ref.displayName ?? ref.name,
      local: ref.local,
    }),
    /** Null when the label has no usable handle (an address that never parsed). */
    named: (label: ActorLabel | null) => {
      if (!label) return null;
      const handle = handleOf(label);
      return /^[^@\s]+@[^@\s]+$/.test(handle) ? { id: label.id, handle, local: label.local } : null;
    },
  };
}
