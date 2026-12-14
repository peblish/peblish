import { type } from 'arktype';
import { Handle, Id, Page, Timestamp } from './wire.ts';

// /api/v1/admin/registration and /api/v1/admin/invites. Only a code's hash is stored, so an
// invite's code is in the answer that creates it and never again.

export const RegistrationOverview = type({
  /** The sign-up switch (registration.enabled). */
  enabled: 'boolean',
  /** The cap on accounts (registration.cap). */
  cap: 'number.integer >= 0',
  /** Accounts the cap counts. */
  accounts: 'number.integer >= 0',
});

export const Invite = type({
  id: Id,
  label: 'string | null',
  /** Where the invite chain starts: the local person it names as the inviter. */
  referrer: Handle.or('null'),
  uses: 'number.integer >= 0',
  maxUses: 'number.integer > 0',
  expiresAt: Timestamp.or('null'),
  status: "'valid' | 'expired' | 'exhausted' | 'revoked'",
  createdAt: Timestamp,
  usedBy: type({ handle: Handle, usedAt: Timestamp, emailVerified: 'boolean', deleted: 'boolean' }).array(),
});

/** A page of the invites, newest first. */
export const InviteList = Page(Invite);

export const InviteCreateBody = type({
  '+': 'reject',
  'label?': 'string <= 200',
  /** A local person's handle; the caller when absent. */
  'referrer?': '0 < string <= 300',
  maxUses: '1 <= number.integer <= 10000',
  /** Absent for an invite that never expires. */
  'expiresInDays?': '7 | 30 | 90',
});

export const CreatedInvite = type({ invite: Invite, code: 'string' });

export const InviteParams = type({ '+': 'reject', id: Id });
