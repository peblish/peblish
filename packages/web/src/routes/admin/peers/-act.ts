import type { PeerInput } from '@peblish/core/peers/update';
import { storable } from '@peblish/core/storable';
import { type } from 'arktype';

// The Peers tab's form: one POST with an `intent` per button (a row's buttons share its reason box).

export const Body = type({
  intent: "'approve' | 'quarantine' | 'pause' | 'resume' | 'block' | 'unblock'",
  domain: 'string',
  'reason?': 'string',
});
export type Body = typeof Body.infer;

/**
 * The form's body, or why it is refused: `target.not_found` for one that names no peer and
 * button, `form.invalid` for a reason with a NUL, which the database cannot store (core's storable).
 */
export function readBody(raw: unknown): Body | 'target.not_found' | 'form.invalid' {
  const body = Body(raw);
  if (body instanceof type.errors) return 'target.not_found';
  return body.reason === undefined || storable.allows(body.reason) ? body : 'form.invalid';
}

/** What each button asks of updatePeer. */
export const changes = {
  approve: { media: 'approved' },
  quarantine: { media: 'quarantined' },
  pause: { inboxPaused: true },
  resume: { inboxPaused: false },
  block: { blocked: true },
  unblock: { blocked: false },
} as const satisfies Record<Body['intent'], PeerInput>;

/**
 * A host as an admin types it: a bare host or a pasted URL, any case, with or without `www` left
 * alone. Null when it is neither (the policy then says peer.invalid_domain for what is left).
 */
export function hostFrom(input: string): string {
  const text = input.trim().toLowerCase();
  return URL.parse(text)?.host || URL.parse(`https://${text}`)?.host || text;
}
