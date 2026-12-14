import { type } from 'arktype';
import { Id, Page, Timestamp } from './wire.ts';

// /api/v1/admin/peers: every server this one knows of, and what it does about each.

export const Peer = type({
  id: Id,
  domain: 'string',
  software: 'string | null',
  /** People we hold from the peer. */
  people: 'number.integer >= 0',
  lastHeardAt: Timestamp.or('null'),
  /** Deliveries failed for the dormancy window and it sent nothing. */
  dormant: 'boolean',
  media: "'approved' | 'quarantined' | 'denied'",
  inboxPaused: 'boolean',
  blocked: 'boolean',
  reason: 'string | null',
  /** When the peer's media was purged, for a peer purged before that action was removed (its media is then denied). */
  purgedAt: Timestamp.or('null'),
  /** The public modlog shows this peer's moderation reasons (the setting modlog.trusted_instances). */
  trusted: 'boolean',
});

/** A page of the peers, by domain. */
export const PeerList = Page(Peer);

export const peerActions = ['approve', 'quarantine', 'pause', 'resume', 'block', 'unblock'] as const;

/** A peer by host (one never seen is added, so it can be blocked in advance) and the action, one per button of the Peers tab. */
export const PeerActionParams = type({ '+': 'reject', domain: '0 < string <= 253', action: type.enumerated(...peerActions) });

export const PeerActionBody = type({ '+': 'reject', 'reason?': 'string <= 10000' });
