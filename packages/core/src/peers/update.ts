import { type } from 'arktype';
import { eq } from 'drizzle-orm';
import { ensureInstance } from '../remote/instances.ts';
import { storable } from '../storable.ts';
import { writeModlog } from '../modlog/write.ts';
import { defineMutation } from '../tx/mutation.ts';
import { peerControls } from './tables.ts';

// Lane MODF (M18). The admin changes what this server does about one peer: quarantine its
// media or approve it again (shown, every peer's default), pause its inbox, block it. A purge
// (media denied, purged_at set) is no longer offered: it hid no more than a quarantine and one
// Approve undid it. A peer purged before then keeps its row until an admin approves or
// quarantines it. A host never seen is added to the instances first, so an admin can
// block one in advance. The change is a non-public modlog row (peer.update) and a peer.updated
// event.

export const PeerInput = type({
  'media?': "'approved' | 'quarantined'",
  'inboxPaused?': 'boolean',
  'blocked?': 'boolean',
  /** No NUL (storable.ts): callers refuse one first. */
  'reason?': storable.and('string <= 10000').or('null'),
});
export type PeerInput = typeof PeerInput.infer;

export const updatePeer = defineMutation({
  action: 'peer.update',
  emits: ['peer.updated'],
  recheck: true,
  async run(t, grant, input: PeerInput) {
    const valid = PeerInput.assert(input);
    const { id: instanceId, domain, origin } = await ensureInstance(t.db, `https://${grant.subject.domain}`);
    // A peer with no row gets its default row first (the same as no row: media shown), so there is
    // always one to lock: two first updates at once then queue on it, instead of both reading "no
    // row" and the later upsert writing the defaults over the earlier one's block. The media is
    // written, not left to the column's default, so a database not yet migrated agrees.
    await t.db.insert(peerControls).values({ instanceId, media: 'approved' }).onConflictDoNothing();
    const [before] = await t.db.select().from(peerControls).where(eq(peerControls.instanceId, instanceId)).for('no key update');
    if (!before) throw new Error(`peer controls for ${domain} vanished`);
    const was = { media: before.media, inboxPaused: before.inboxPaused, blocked: before.blocked };
    const now = new Date();
    const next = {
      media: valid.media ?? was.media,
      inboxPaused: valid.inboxPaused ?? was.inboxPaused,
      blocked: valid.blocked ?? was.blocked,
    };
    // A blank or missing reason keeps the one stored; the modlog row records only what this change gave.
    const reason = valid.reason?.trim() || null;
    const row = { ...next, reason: reason ?? before.reason, changedBy: grant.actorId, updatedAt: now };
    await t.db.update(peerControls).set(row).where(eq(peerControls.instanceId, instanceId));
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const key of ['media', 'inboxPaused', 'blocked'] as const) {
      if (was[key] !== next[key]) changes[key] = { before: was[key], after: next[key] };
    }
    const modlogId = await writeModlog(t.db, grant, {
      community: null,
      target: { apId: origin },
      reason,
      details: { public: false, changes },
    });
    await t.emit({ type: 'peer.updated', v: 1, instanceId, domain, ...next, modlogId });
    return { instanceId, modlogId };
  },
});
