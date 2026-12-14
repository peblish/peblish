import type { ActingPrincipal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { and, asc, count, eq, gt, sql, type SQL } from 'drizzle-orm';
import { adminReader } from '../authz/admin-read.ts';
import { db as readDb, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { instances } from '../db/tables/instances.ts';
import type { Result } from '../identity/result.ts';
import { instanceHealth } from '../remote/tables.ts';
import { readSetting } from '../settings/read.ts';
import { peerControls } from './tables.ts';

// The Peers tab's list (lane MODF): every instance we know of except this one.

export type PeerRow = {
  instanceId: Uuid;
  domain: string;
  software: string | null;
  /** People (Person actors) we hold from the instance. */
  people: number;
  lastHeardAt: string | null;
  /** Dormant: deliveries failed for the dormancy window and it sent nothing (read only here). */
  dormant: boolean;
  media: 'quarantined' | 'approved' | 'denied';
  inboxPaused: boolean;
  blocked: boolean;
  reason: string | null;
  purgedAt: string | null;
};

/** Peer rows under `where`, in `order`, with their people, health and controls. */
async function peerRows(q: Queryable, where: SQL | undefined, order: SQL[], limit?: number): Promise<PeerRow[]> {
  const people = q
    .select({ instanceId: actors.instanceId, n: count().as('n') })
    .from(actors)
    .where(eq(actors.kind, 'Person'))
    .groupBy(actors.instanceId)
    .as('people');
  const query = q
    .select({
      instance: instances,
      control: peerControls,
      people: sql<number>`coalesce(${people.n}, 0)::int`,
      health: instanceHealth.state,
    })
    .from(instances)
    .leftJoin(peerControls, eq(peerControls.instanceId, instances.id))
    .leftJoin(people, eq(people.instanceId, instances.id))
    .leftJoin(instanceHealth, eq(instanceHealth.instanceId, instances.id))
    .where(and(eq(instances.local, false), where))
    .orderBy(...order);
  const rows = await (limit === undefined ? query : query.limit(limit));
  return rows.map(({ instance, control, people, health }) => ({
    instanceId: instance.id,
    domain: instance.domain,
    software: instance.software,
    people,
    lastHeardAt: instance.lastSeenAt?.toISOString() ?? null,
    dormant: health === 'dormant',
    media: control?.media ?? 'approved',
    inboxPaused: control?.inboxPaused ?? false,
    blocked: control?.blocked ?? false,
    reason: control?.reason ?? null,
    purgedAt: control?.purgedAt?.toISOString() ?? null,
  }));
}

/** Every peer, and the domains whose modlog reasons the public modlog shows (the tab marks them); for an admin only (adminReader). */
export async function listPeers(
  viewer: ActingPrincipal | null,
  q: Queryable = readDb(),
): Promise<Result<{ peers: PeerRow[]; trusted: string[] }>> {
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const peers = await peerRows(q, undefined, [sql`${instances.lastSeenAt} desc nulls last`, asc(instances.domain)]);
  return { ok: true, peers, trusted: await readSetting('modlog.trusted_instances', q) };
}

/**
 * A page of the peers by domain, after the domain `after` (the last of an earlier page), with
 * `limit + 1` rows read so the caller knows whether more follow, and the trusted domains. For an
 * admin only (adminReader).
 */
export async function pagePeers(
  viewer: ActingPrincipal | null,
  page: { after?: string | null; limit: number },
  q: Queryable = readDb(),
): Promise<Result<{ peers: PeerRow[]; trusted: string[] }>> {
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const where = page.after ? gt(instances.domain, page.after) : undefined;
  const peers = await peerRows(q, where, [asc(instances.domain)], page.limit + 1);
  return { ok: true, peers, trusted: await readSetting('modlog.trusted_instances', q) };
}

/** One peer by its instance id, null when it is none (or this server); for an admin only (adminReader). */
export async function readPeer(
  viewer: ActingPrincipal | null,
  instanceId: Uuid,
  q: Queryable = readDb(),
): Promise<Result<{ peer: PeerRow | null; trusted: string[] }>> {
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const [peer] = await peerRows(q, eq(instances.id, instanceId), [asc(instances.domain)], 1);
  return { ok: true, peer: peer ?? null, trusted: await readSetting('modlog.trusted_instances', q) };
}
