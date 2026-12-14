import type { Uuid } from '@peblish/schema/ids';
import { and, eq, inArray, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { db, type Queryable } from '../db/read.ts';
import { instances } from '../db/tables/instances.ts';
import { hostAndParents } from './domains.ts';
import { peerControls } from './tables.ts';

// What this server does about a peer (lane MODF, M18). Four independent controls:
//
// - Quarantine and purge touch media only: the proxy answers 404 and pages show text, not images,
//   until an admin approves the peer's media again. A peer's media is shown until an admin
//   quarantines or purges it, a new peer's included.
// - Inbox pause touches intake only: the inbox answers 503 and the peer retries later.
// - Block does all of that, plus 403 at intake, no delivery to the peer, and no posts of its
//   people or communities in feeds.
//
// No authz policy reads peer_controls, so these reads take no locks. A peer with no row is new:
// nothing is held back from it.

/** What the inbox does with an activity its signer sent: take it, ask the peer to retry later (503), or refuse it (403). */
export type Intake = 'accept' | 'paused' | 'blocked';

const hostOf = (apId: string) => URL.parse(apId)?.host ?? null;

/** The controls of the peer that hosts `apId`; null when it is unknown or this server's own. */
async function controlsOf(q: Queryable, apId: string) {
  const host = hostOf(apId);
  if (host === null) return null;
  const [row] = await q
    .select({ blocked: peerControls.blocked, inboxPaused: peerControls.inboxPaused })
    .from(peerControls)
    .innerJoin(instances, eq(instances.id, peerControls.instanceId))
    .where(and(eq(instances.domain, host), eq(instances.local, false)));
  return row ?? null;
}

/** The intake rule for the instance of the actor whose key signed the request. */
export async function intakeFor(q: Queryable, signerApId: string): Promise<Intake> {
  const controls = await controlsOf(q, signerApId);
  if (controls?.blocked) return 'blocked';
  return controls?.inboxPaused ? 'paused' : 'accept';
}

/** Whether the actor's instance is blocked. */
export async function instanceBlocked(q: Queryable, actorApId: string): Promise<boolean> {
  return (await controlsOf(q, actorApId))?.blocked === true;
}

/** The blocked peers' domains, for lists that leave them out (the community directory). */
export async function blockedDomains(q: Queryable = db()): Promise<string[]> {
  const rows = await q
    .select({ domain: instances.domain })
    .from(peerControls)
    .innerJoin(instances, eq(instances.id, peerControls.instanceId))
    .where(and(eq(peerControls.blocked, true), eq(instances.local, false)));
  return rows.map((row) => row.domain);
}

/** Whether deliveries to this instance are held back (a blocked peer). */
export async function deliveryBlocked(instanceId: Uuid, q: Queryable = db()): Promise<boolean> {
  const [row] = await q.select({ blocked: peerControls.blocked }).from(peerControls).where(eq(peerControls.instanceId, instanceId));
  return row?.blocked === true;
}

/** The known instances at or above `host` (itself, then each parent domain), most specific first, with their media controls (null without a row). */
async function peersAbove(host: string, q: Queryable) {
  const rows = await q
    .select({ domain: instances.domain, local: instances.local, media: peerControls.media, blocked: peerControls.blocked })
    .from(instances)
    .leftJoin(peerControls, eq(peerControls.instanceId, instances.id))
    .where(inArray(instances.domain, hostAndParents(host.toLowerCase())));
  return rows.toSorted((a, b) => b.domain.length - a.domain.length);
}

/**
 * Whether media under these peers is shown. The most specific one that is this server or has a
 * row decides: shown unless an admin quarantined or purged its media or blocked it. A peer without
 * a row decides nothing, so a host found under a quarantined domain stays quarantined with it.
 * With none deciding, it is shown.
 */
function shown(peers: { local: boolean; media: string | null; blocked: boolean | null }[]): boolean {
  const decides = peers.find((peer) => peer.local || peer.media !== null);
  return !decides || decides.local || (decides.media === 'approved' && decides.blocked !== true);
}

/**
 * Whether media from this host may reach viewers through the proxy. A host at or under a known
 * peer's domain follows the most specific such peer with controls (`shown`); a host that belongs
 * to no known peer (a link preview's image on a plain website) passes, as does anything on this
 * server's own domain.
 */
export async function mediaAllowed(host: string, q: Queryable = db()): Promise<boolean> {
  return shown(await peersAbove(host, q));
}

/**
 * Whether images of content this peer supplied may reach viewers, wherever they are hosted: the
 * supplier (the instances at or above `host`) must be shown as `mediaAllowed` has it. Unlike
 * `mediaAllowed`, an unknown supplier is refused: content always comes from a known instance.
 */
export async function supplierMediaAllowed(host: string, q: Queryable = db()): Promise<boolean> {
  const peers = await peersAbove(host, q);
  return peers.length > 0 && shown(peers);
}

/**
 * The domains whose media is denied (an admin quarantined or purged it, or blocked the peer), for
 * renderers that resolve many image URLs at once: a host at or under one of them is treated like
 * remote media switched off. A peer without a row and the local instance are never listed.
 */
export async function deniedMediaDomains(q: Queryable = db()): Promise<string[]> {
  const rows = await q
    .select({ domain: instances.domain })
    .from(instances)
    .innerJoin(peerControls, eq(peerControls.instanceId, instances.id))
    .where(and(eq(instances.local, false), or(sql`${peerControls.media} <> 'approved'`, eq(peerControls.blocked, true))));
  return rows.map((row) => row.domain);
}

/**
 * SQL true when this server blocks the instance `instanceId` names (its peer controls): for a list
 * of actors that leaves out those on a blocked host, as the directory does by domain.
 */
export const peerBlocked = (instanceId: SQLWrapper): SQL =>
  sql`exists (select 1 from ${peerControls} as pc where pc.instance_id = ${instanceId} and pc.blocked)`;
