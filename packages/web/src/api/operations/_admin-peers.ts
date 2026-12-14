import type { PeerRow } from '@peblish/core/peers/read';
import type { Peer } from '@peblish/schema/api/admin-peers';

export const peer = (row: PeerRow, trusted: readonly string[]): typeof Peer.infer => ({
  id: row.instanceId,
  domain: row.domain,
  software: row.software,
  people: row.people,
  lastHeardAt: row.lastHeardAt,
  dormant: row.dormant,
  media: row.media,
  inboxPaused: row.inboxPaused,
  blocked: row.blocked,
  reason: row.reason,
  purgedAt: row.purgedAt,
  trusted: trusted.includes(row.domain),
});
