import type { ActingPrincipal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { adminReader } from '../authz/admin-read.ts';
import { db } from '../db/read.ts';
import { localInstance } from '../db/local-instance.ts';
import { actors } from '../db/tables/actors.ts';
import { posts } from '../db/tables/content.ts';
import { instances } from '../db/tables/instances.ts';
import { media } from '../db/tables/media.ts';
import { mediaEvidence, type HoldAuthority } from '../evidence/tables.ts';
import type { Result } from '../identity/result.ts';
import { readSetting } from '../settings/read.ts';
import { scanConfig } from './config.ts';
import { heldSql, holdKeepsBytes } from './purge.ts';
import { mediaBlocklist, mediaScans } from './tables.ts';
import { mediaUrl } from './usage.ts';

// Owned by lane SAFE. What the admin Media tab shows: facts and counts, never an image, and no
// link to one. Dates are ISO strings so the page's server function can hand them to the browser.

/** `handle` is `@name@host`; the id and `local` let the API name the person as it names any other. */
export type Person = { id: Uuid; handle: string; local: boolean } | null;

export type QuarantineRow = {
  mediaId: Uuid;
  evidenceId: Uuid;
  sha256: string | null;
  mimeType: string | null;
  byteSize: number | null;
  uploader: Person;
  /** 'Blocklist' or the provider's name. */
  source: string;
  classification: string;
  matchType: 'exact' | 'near' | null;
  uploadedAt: string;
  quarantinedAt: string;
  /** Posts that still show the image. */
  livePosts: { id: Uuid; title: string }[];
  holdAuthority: HoldAuthority | null;
  holdReference: string | null;
  holdUntil: string | null;
  /** An AFP hold in force: it keeps the bytes and stops the automatic block. */
  bytesHeld: boolean;
  /** When the undecided window ends and the image is blocked, unless an AFP hold stands. */
  blocksAt: string;
};

export type FailedRow = { mediaId: Uuid; uploader: Person; at: string; reason: string };

export type HashRow = { id: Uuid; sha256: string; category: string; reason: string | null; addedAt: string; addedBy: Person };

export type EvidenceRow = {
  evidenceId: Uuid;
  mediaId: Uuid;
  manifestSha256: string;
  status: 'open' | 'confirmed' | 'released';
  decidedAt: string | null;
  decidedBy: Person;
  /**
   * The image's one stored object now, whatever this incident's status (a later incident may have
   * moved it on): purged: gone; kept: stored and served, the image is clean; held: kept by an AFP
   * hold in force on any of its incidents; waiting: still stored, for a decision or the purge.
   */
  bytes: 'held' | 'purged' | 'kept' | 'waiting';
  holdAuthority: HoldAuthority | null;
  holdReference: string | null;
  holdUntil: string | null;
  retainUntil: string | null;
  /** The manifest as pretty JSON text: facts about the image, never the image. */
  manifest: string;
};

export type MediaOverview = {
  scanner: { kind: 'provider' | 'local-only' | 'none'; providers: string[] };
  uploadsEnabled: boolean;
  remoteMediaEnabled: boolean;
  undecidedPurgeDays: number;
  counts: { quarantined: number; failed24h: number; blocked: number; hashes: number; evidence: number };
  quarantine: QuarantineRow[];
  failed: FailedRow[];
  hashes: HashRow[];
  evidence: EvidenceRow[];
};

const iso = (date: Date | null) => date?.toISOString() ?? null;

/** `@name@host` for an actor id, as one lookup for a set of ids. */
async function people(ids: (Uuid | null)[]): Promise<Map<Uuid, NonNullable<Person>>> {
  const wanted = [...new Set(ids.filter((id): id is Uuid => id !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await db()
    .select({ id: actors.id, name: actors.name, domain: instances.domain, local: actors.local })
    .from(actors)
    .innerJoin(instances, eq(instances.id, actors.instanceId))
    .where(inArray(actors.id, wanted));
  return new Map(rows.map((row) => [row.id, { id: row.id, handle: `@${row.name}@${row.domain}`, local: row.local }]));
}

/** The live posts that show each of `ids`, from one scan of posts for local media URLs. */
async function livePosts(ids: Uuid[]): Promise<Map<Uuid, { id: Uuid; title: string }[]>> {
  const found = new Map<Uuid, { id: Uuid; title: string }[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return found;
  const prefix = mediaUrl((await localInstance(db())).origin, '');
  const rows = await db()
    .select({ id: posts.id, title: posts.title, url: posts.url, thumbnailUrl: posts.thumbnailUrl })
    .from(posts)
    .where(
      and(
        or(sql`${posts.url} like ${`${prefix}%`}`, sql`${posts.thumbnailUrl} like ${`${prefix}%`}`),
        isNull(posts.removedAt),
        isNull(posts.deletedAt),
      ),
    );
  for (const row of rows)
    for (const url of [row.url, row.thumbnailUrl]) {
      const id = url?.startsWith(prefix) ? url.slice(prefix.length) : null;
      if (id && found.has(id)) found.get(id)!.push({ id: row.id, title: row.title });
    }
  return found;
}

type OpenRow = { evidence: typeof mediaEvidence.$inferSelect; media: typeof media.$inferSelect };

/** Open evidence on quarantined media, newest first, under `where`, with its position text (microseconds kept). */
const openQuarantine = (where: SQL | undefined, limit: number) =>
  db()
    .select({ evidence: mediaEvidence, media, at: sql<string>`${mediaEvidence.createdAt}::text` })
    .from(mediaEvidence)
    .innerJoin(media, eq(media.id, mediaEvidence.mediaId))
    .where(and(eq(media.scanState, 'quarantined'), eq(mediaEvidence.status, 'open'), where))
    .orderBy(desc(mediaEvidence.createdAt), desc(mediaEvidence.id))
    .limit(limit);

/** The quarantine rows the tab and the API show, with their uploaders and the live posts that show each image. */
async function quarantineOf(open: OpenRow[], now: Date): Promise<QuarantineRow[]> {
  const config = scanConfig();
  const [who, postsByMedia] = await Promise.all([people(open.map((row) => row.media.ownerId)), livePosts(open.map((row) => row.media.id))]);
  return open.map(({ evidence, media: row }) => ({
    mediaId: row.id,
    evidenceId: evidence.id,
    sha256: row.sha256,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    uploader: row.ownerId ? (who.get(row.ownerId) ?? null) : null,
    source:
      evidence.source === 'list'
        ? 'Blocklist'
        : ((evidence.manifest as { verdict?: { provider?: string } }).verdict?.provider ?? 'provider'),
    classification: evidence.classification,
    matchType: evidence.matchType === 'exact' || evidence.matchType === 'near' ? evidence.matchType : null,
    uploadedAt: row.createdAt.toISOString(),
    quarantinedAt: evidence.createdAt.toISOString(),
    livePosts: postsByMedia.get(row.id) ?? [],
    holdAuthority: evidence.holdAuthority,
    holdReference: evidence.holdReference,
    holdUntil: iso(evidence.holdUntil),
    bytesHeld: holdKeepsBytes(evidence, now),
    blocksAt: new Date(evidence.createdAt.getTime() + config.undecidedPurgeDays * 86_400_000).toISOString(),
  }));
}

const hashOf = (row: typeof mediaBlocklist.$inferSelect, addedBy: Person): HashRow => ({
  id: row.id,
  sha256: row.value,
  category: row.category,
  reason: row.reason,
  addedAt: row.createdAt.toISOString(),
  addedBy,
});

/** Where a page of the quarantine left off: the last evidence's created_at as Postgres prints it, and its id. */
export type QuarantinePosition = { at: string; id: Uuid };

/**
 * A page of the quarantine, newest first, after `after` (a position from an earlier page,
 * checked by the caller as a real instant); `limit + 1` rows are read so the caller knows whether
 * more follow. For an admin only (adminReader).
 */
export async function pageQuarantine(
  viewer: ActingPrincipal | null,
  page: { after?: QuarantinePosition | null; limit: number },
  now = new Date(),
): Promise<Result<{ quarantine: (QuarantineRow & { position: QuarantinePosition })[] }>> {
  const allowed = await adminReader(viewer);
  if (!allowed.ok) return allowed;
  const { after } = page;
  const where = after ? sql`(${mediaEvidence.createdAt}, ${mediaEvidence.id}) < (${after.at}::timestamptz, ${after.id}::uuid)` : undefined;
  const open = await openQuarantine(where, page.limit + 1);
  const rows = await quarantineOf(open, now);
  return { ok: true, quarantine: rows.map((row, index) => ({ ...row, position: { at: open[index]!.at, id: row.evidenceId } })) };
}

/** One blocklist entry by id, null when there is none; for an admin only (adminReader). */
export async function readBlockedHash(viewer: ActingPrincipal | null, id: Uuid): Promise<Result<{ hash: HashRow | null }>> {
  const allowed = await adminReader(viewer);
  if (!allowed.ok) return allowed;
  const [row] = await db().select().from(mediaBlocklist).where(eq(mediaBlocklist.id, id));
  if (!row) return { ok: true, hash: null };
  const who = await people([row.addedBy]);
  return { ok: true, hash: hashOf(row, row.addedBy ? (who.get(row.addedBy) ?? null) : null) };
}

/** Everything the Media tab shows; for an admin only (adminReader). */
export async function mediaOverview(viewer: ActingPrincipal | null, now = new Date()): Promise<Result<MediaOverview>> {
  const allowed = await adminReader(viewer);
  if (!allowed.ok) return allowed;
  const config = scanConfig();
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const [quarantined] = await db().select({ n: count() }).from(media).where(eq(media.scanState, 'quarantined'));
  const [failed24h] = await db()
    .select({ n: count() })
    .from(media)
    .where(and(eq(media.scanState, 'failed'), gt(media.scannedAt, dayAgo)));
  const [blocked] = await db().select({ n: count() }).from(media).where(eq(media.scanState, 'blocked'));
  const [hashCount] = await db().select({ n: count() }).from(mediaBlocklist);
  const [evidenceCount] = await db().select({ n: count() }).from(mediaEvidence);

  const open = await openQuarantine(undefined, 100);
  const failedRows = await db()
    .select({ id: media.id, ownerId: media.ownerId, at: media.scannedAt, createdAt: media.createdAt, error: mediaScans.lastError })
    .from(media)
    .leftJoin(mediaScans, eq(mediaScans.mediaId, media.id))
    .where(eq(media.scanState, 'failed'))
    .orderBy(desc(media.scannedAt))
    .limit(20);
  const hashRows = await db().select().from(mediaBlocklist).orderBy(desc(mediaBlocklist.createdAt)).limit(500);
  const evidenceRows = await db()
    .select({
      evidence: mediaEvidence,
      storageKey: media.storageKey,
      scanState: media.scanState,
      held: heldSql(media.id, now).mapWith(Boolean),
    })
    .from(mediaEvidence)
    .innerJoin(media, eq(media.id, mediaEvidence.mediaId))
    .where(or(ne(mediaEvidence.status, 'open'), isNotNull(mediaEvidence.holdUntil)))
    .orderBy(desc(mediaEvidence.createdAt))
    .limit(50);

  const who = await people([
    ...failedRows.map((row) => row.ownerId),
    ...hashRows.map((row) => row.addedBy),
    ...evidenceRows.map((row) => row.evidence.decidedBy),
  ]);
  const quarantine = await quarantineOf(open, now);
  const person = (id: Uuid | null): Person => (id ? (who.get(id) ?? null) : null);

  return {
    ok: true,
    scanner: {
      kind: config.arachnid ? 'provider' : config.localOnly ? 'local-only' : 'none',
      providers: config.arachnid ? ['arachnid'] : [],
    },
    uploadsEnabled: await readSetting('uploads.enabled'),
    remoteMediaEnabled: await readSetting('remote_media.enabled'),
    undecidedPurgeDays: config.undecidedPurgeDays,
    counts: {
      quarantined: quarantined?.n ?? 0,
      failed24h: failed24h?.n ?? 0,
      blocked: blocked?.n ?? 0,
      hashes: hashCount?.n ?? 0,
      evidence: evidenceCount?.n ?? 0,
    },
    quarantine,
    failed: failedRows.map((row) => ({
      mediaId: row.id,
      uploader: person(row.ownerId),
      at: (row.at ?? row.createdAt).toISOString(),
      reason: row.error ?? '',
    })),
    hashes: hashRows.map((row) => hashOf(row, person(row.addedBy))),
    evidence: evidenceRows.map(({ evidence, storageKey, scanState, held }) => ({
      evidenceId: evidence.id,
      mediaId: evidence.mediaId,
      manifestSha256: evidence.manifestSha256,
      status: evidence.status,
      decidedAt: iso(evidence.decidedAt),
      decidedBy: person(evidence.decidedBy),
      bytes: storageKey === null ? 'purged' : scanState === 'clean' ? 'kept' : held ? 'held' : 'waiting',
      holdAuthority: evidence.holdAuthority,
      holdReference: evidence.holdReference,
      holdUntil: iso(evidence.holdUntil),
      retainUntil: iso(evidence.retainUntil),
      manifest: JSON.stringify(evidence.manifest, null, 2),
    })),
  };
}
