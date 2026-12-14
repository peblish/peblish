import type { Uuid } from '@peblish/schema/ids';
import type { Page, PostView } from '@peblish/schema/views';
import { and, asc, desc, eq, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { freshModerator } from '../authz/roles.ts';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { follows } from '../db/tables/follows.ts';
import { posts } from '../db/tables/content.ts';
import { communityModerators } from '../db/tables/moderation.ts';
import type { NsfwChoice } from '../communities/gate.ts';
import { communityRemovals } from '../moderation/tables.ts';
import { shownByChoice } from '../posts/feed-predicate.ts';
import { postViews, type PostRow, type Viewer } from '../posts/read.ts';
import { feedPredicates } from '../registry/feed-predicates.gen.ts';
import { decodeCursor, encodeCursor, periodMs, type Cursor } from './cursor.ts';
import { defaultPageSize, defaultPeriod, maxDepth, type FeedName, type Period, type Sort } from './input.ts';

// The feed read model (D01 feeds, D02 Hot, D04 New and Old, D05 Top by period). One query
// finds the page's keys (id and sort key, no wide columns), the posts are fetched by id, and
// postViews (posts/read.ts) turns them into views and withholds what a viewer may not see.
// There is no rank table and no refresh job: Hot is computed in the query over the week it
// ranks, against the clock the first page fixed (`asOf`, carried in the cursor).

export type FeedRequest = {
  feed: FeedName;
  sort: Sort;
  /** The window of Top; ignored by the other sorts. */
  period?: Period;
  /** The previous page's `next`. One that does not belong to this sort and period, or is not valid, is ignored. */
  cursor?: string | undefined;
  /**
   * How many posts, at most `maxDepth`: a page of the list (20), or all the rows a feed's address holds,
   * in one key query (Hot's two, over the week and what is older, never share a post), so no post comes twice.
   */
  limit?: number;
  /** One community's posts (its page) or one author's (a profile), on top of the feed's own conditions; use with feed 'all'. */
  scope?: FeedScope;
  /**
   * A Hide NSFW choice the list narrows by. Absent (the website), a feed lists every post the
   * viewer's declaration allows, each under its own cover; the API passes its caller's choice,
   * so every post it lists can be opened with the same choice.
   */
  nsfw?: NsfwChoice;
  /**
   * Lead the first page (no cursor) with the list's pinned posts (readPinned), and leave those out of every page's
   * rows, so each post shows once: Home and Local take a site admin's pins, a community's scope its moderators'.
   * Other lists (Subscribed, Moderating, a profile) have none. Lemmy does the same with its first sort key.
   */
  pinned?: boolean;
};

export type FeedScope = { communityId: Uuid } | { authorId: Uuid };

/** A post found by a feed query: enough to order it, to cut the page and to continue after it. */
export type Key = {
  id: Uuid;
  /** published_at in microseconds since the epoch, exact. */
  pub: number;
  score: number;
  /** Hot's rank for a post inside its window; null for the rest. */
  rank: number | null;
};

/** Lemmy ranks the posts of the last week and gives every older one a rank of zero. */
const hotWindowMs = 7 * 24 * 3_600_000;

const msToInstant = (ms: number) => sql`('epoch'::timestamptz + ${ms}::bigint * interval '1 millisecond')`;
const microsToInstant = (micros: number) => sql`('epoch'::timestamptz + ${micros}::bigint * interval '1 microsecond')`;

// The date index is `published_at desc nulls last`; Postgres only walks it for an ORDER BY that says the same
// (its default for desc is nulls first), or backwards for `asc nulls first`.
const newestFirst = sql`${posts.publishedAt} desc nulls last`;
const oldestFirst = sql`${posts.publishedAt} asc nulls first`;

const score = sql`(${posts.upvotes} - ${posts.downvotes})`;
const topFirst = sql`${score} desc nulls last, ${posts.id} desc nulls last`;
const publishedMicros = sql`(extract(epoch from ${posts.publishedAt}) * 1000000)::float8`;

/** `(published_at, id)` after or before a position, with a plain bound on published_at the date index can start from. */
const beyond = (direction: 'before' | 'after', micros: number, id: string) => {
  const at = microsToInstant(micros);
  return direction === 'before'
    ? sql`${posts.publishedAt} <= ${at} and (${posts.publishedAt}, ${posts.id}) < (${at}, ${id}::uuid)`
    : sql`${posts.publishedAt} >= ${at} and (${posts.publishedAt}, ${posts.id}) > (${at}, ${id}::uuid)`;
};

/**
 * Lemmy's hot rank: log10(max(1, score + 3)) / (hours since publishing + 2) ^ 1.8, for a post
 * published inside the window before `asOf` (the query keeps the others out).
 */
const hotRank = (asOf: number) =>
  sql`(log(greatest(1, ${score} + 3)::float8) / power(extract(epoch from (${msToInstant(asOf)} - ${posts.publishedAt}))::float8 / 3600 + 2, 1.8))`;

/**
 * The communities whose posts a viewer's Subscribed feed shows: their accepted follows. The feed
 * reads them first and passes them as an array, so the planner knows how many there are and
 * picks the plan for this viewer (walk the date or score index for many follows, read each
 * community for a few). A sub-select here was estimated at a fixed share of communities, so a
 * viewer with 130 follows read all 43,793 of their posts and sorted them (feeds/perf.test.ts).
 */
export async function followedCommunities(q: Queryable, viewer: NonNullable<Viewer>): Promise<Uuid[]> {
  const rows = await q
    .select({ id: follows.followeeId })
    .from(follows)
    .where(and(eq(follows.followerId, viewer.actorId), eq(follows.state, 'accepted')));
  return rows.map(({ id }) => id);
}

/**
 * The predicates every feed applies for this viewer, whatever else it asks: the registered
 * feedPredicates (the age gate, the viewer's blocks, peer controls). Part of `visible`; exported
 * for a count over posts whose community is already known to be open (the directory's).
 */
export function shownTo(viewer: Viewer): SQL[] {
  return feedPredicates.flatMap((predicate) => predicate.where(viewer && { actorId: viewer.actorId }) ?? []);
}

/**
 * What every feed shows: live posts of open communities, published by the page's clock, past the
 * predicates. Subscribed needs `followed` from followedCommunities. Exported for the profile activity.
 */
export function visible(feed: FeedName, viewer: Viewer, asOf: number, scope?: FeedScope, followed?: readonly Uuid[]): SQL[] {
  const conditions: SQL[] = [
    isNull(posts.deletedAt),
    isNull(posts.removedAt),
    lte(posts.publishedAt, msToInstant(asOf)),
    sql`exists (
      select 1 from ${actors} as open_community
      where open_community.id = ${posts.communityId} and open_community.kind = 'Group' and open_community.deleted_at is null
        ${feed === 'local' ? sql`and open_community.local` : sql``}
    )`,
    sql`not exists (select 1 from ${communityRemovals} where ${communityRemovals.communityId} = ${posts.communityId})`,
  ];
  if (viewer && feed === 'subscribed') {
    if (!followed) throw new TypeError('visible: the Subscribed feed needs the followed communities');
    conditions.push(sql`${posts.communityId} = any(${sql.param(followed)}::uuid[])`);
  }
  if (viewer && feed === 'moderating')
    conditions.push(
      sql`exists (
        select 1 from ${communityModerators}
        where ${communityModerators.moderatorId} = ${viewer.actorId} and ${communityModerators.communityId} = ${posts.communityId} and ${freshModerator}
      )`,
    );
  if (scope) conditions.push('communityId' in scope ? eq(posts.communityId, scope.communityId) : eq(posts.authorId, scope.authorId));
  conditions.push(...shownTo(viewer));
  return conditions;
}

/**
 * Whether `viewer` would see any post at all in `feed`, by the feed's own rules and no sort or period: one row,
 * read only when a first page came back empty, to tell a server with no local posts yet from a quiet window.
 */
export async function feedHasPosts(feed: Exclude<FeedName, 'subscribed'>, viewer: Viewer, q: Queryable = db()): Promise<boolean> {
  const rows = await q
    .select({ id: posts.id })
    .from(posts)
    .where(and(...visible(feed, viewer, Date.now())))
    .limit(1);
  return rows.length > 0;
}

type Reading = {
  q: Queryable;
  feed: FeedName;
  sort: Sort;
  period: Period;
  viewer: Viewer;
  asOf: number;
  cursor: Cursor | null;
  scope?: FeedScope | undefined;
  /** Subscribed only: followedCommunities(viewer). */
  followed?: readonly Uuid[] | undefined;
  nsfw?: NsfwChoice | undefined;
  /** The pinned posts that lead the list, which its rows leave out. */
  without?: readonly Uuid[] | undefined;
};

/** `visible` for one key query, narrowed by the request's Hide NSFW choice when it gave one, less the pins that lead it. */
function listed({ feed, viewer, asOf, scope, followed, nsfw, without }: Reading): SQL[] {
  const conditions = visible(feed, viewer, asOf, scope, followed);
  const chosen = nsfw && shownByChoice(nsfw);
  if (chosen) conditions.push(chosen);
  if (without?.length) conditions.push(sql`${posts.id} <> all(${sql.param(without)}::uuid[])`);
  return conditions;
}

const keyColumns = (rank: SQL | null) => ({
  id: posts.id,
  pub: sql<number>`${publishedMicros}`.mapWith(Number),
  score: sql<number>`${score}`.mapWith(Number),
  rank: sql<number | null>`${rank ?? sql`null::float8`}`.mapWith((value: unknown) => (value === null ? null : Number(value))),
});

/** New and Old: by date, then id. */
function byDate(reading: Reading, direction: 'new' | 'old', want: number) {
  const { q, cursor } = reading;
  const conditions = listed(reading);
  if (cursor) conditions.push(beyond(direction === 'new' ? 'before' : 'after', cursor.pub, cursor.id));
  return q
    .select(keyColumns(null))
    .from(posts)
    .where(and(...conditions))
    .orderBy(...(direction === 'new' ? [newestFirst, desc(posts.id)] : [oldestFirst, asc(posts.id)]))
    .limit(want);
}

/** Top: by score, then id, inside the period before `asOf`. */
function byScore(reading: Reading, want: number) {
  const { q, period, asOf, cursor } = reading;
  const conditions = listed(reading);
  if (period !== 'all') conditions.push(sql`${posts.publishedAt} > ${msToInstant(asOf - periodMs[period])}`);
  if (cursor && cursor.score !== undefined)
    conditions.push(sql`${score} <= ${cursor.score} and (${score}, ${posts.id}) < (${cursor.score}, ${cursor.id}::uuid)`);
  return q
    .select(keyColumns(null))
    .from(posts)
    .where(and(...conditions))
    .orderBy(topFirst)
    .limit(want);
}

/** Hot, first phase: the posts of the last week by rank, then date, then id. */
function byRank(reading: Reading, want: number) {
  const { q, asOf, cursor } = reading;
  const conditions = listed(reading);
  conditions.push(sql`${posts.publishedAt} > ${msToInstant(asOf - hotWindowMs)}`);
  const rank = hotRank(asOf);
  if (cursor && typeof cursor.rank === 'number')
    conditions.push(
      sql`(${rank}, ${posts.publishedAt}, ${posts.id}) < (${cursor.rank}::float8, ${microsToInstant(cursor.pub)}, ${cursor.id}::uuid)`,
    );
  return q
    .select(keyColumns(rank))
    .from(posts)
    .where(and(...conditions))
    .orderBy(sql`${rank} desc`, newestFirst, desc(posts.id))
    .limit(want);
}

/** Hot, second phase: posts older than the window have no rank, so they follow newest first. */
function afterWindow(reading: Reading, want: number) {
  const { q, asOf, cursor } = reading;
  const conditions = listed(reading);
  conditions.push(lte(posts.publishedAt, msToInstant(asOf - hotWindowMs)));
  if (cursor && cursor.rank === null) conditions.push(beyond('before', cursor.pub, cursor.id));
  return q
    .select(keyColumns(null))
    .from(posts)
    .where(and(...conditions))
    .orderBy(newestFirst, desc(posts.id))
    .limit(want);
}

/**
 * The key queries a page runs, in order, each for at most `want` rows: one for every sort but
 * Hot, which may need a second to continue past its week. Exported so the performance test can
 * EXPLAIN the very statements.
 */
export function keyQueries(reading: Reading): ((want: number) => { toSQL(): { sql: string; params: unknown[] } } & PromiseLike<Key[]>)[] {
  switch (reading.sort) {
    case 'new':
    case 'old':
      return [(want) => byDate(reading, reading.sort === 'new' ? 'new' : 'old', want)];
    case 'top':
      return [(want) => byScore(reading, want)];
    case 'hot':
      // A cursor already in the second phase has nothing left to rank.
      return reading.cursor?.rank === null
        ? [(want) => afterWindow(reading, want)]
        : [(want) => byRank(reading, want), (want) => afterWindow(reading, want)];
  }
}

async function readKeys(reading: Reading, want: number): Promise<Key[]> {
  const keys: Key[] = [];
  for (const query of keyQueries(reading)) {
    if (keys.length >= want) break;
    keys.push(...(await query(want - keys.length)));
  }
  return keys;
}

function cursorAfter(key: Key, sort: Sort, period: Period, asOf: number): Cursor {
  const position = { v: 1, sort, period, asOf, pub: key.pub, id: key.id } as const;
  if (sort === 'top') return { ...position, score: key.score };
  if (sort === 'hot') return { ...position, rank: key.rank };
  return position;
}

/**
 * One page of a feed for `viewer` (null when signed out). Subscribed and Moderating need a
 * viewer and are empty without one. `next` is null on the last page; a page boundary never
 * repeats or skips a post while the data is unchanged, and a post published after the first
 * page, or a vote after it for the sorts that read the score, cannot reorder the pages that
 * follow the ones already read, except for the score of a post still ahead of the cursor.
 */
export async function readFeed(request: FeedRequest, viewer: Viewer, q: Queryable = db()): Promise<Page<PostView>> {
  const { items, next } = await readFeedRows(request, viewer, q);
  return { items: items.length === 0 ? [] : await postViews(items, viewer, q), next };
}

/** readFeed's rows before they become views, in the page's order: for a reader that describes them another way (postPages). */
export async function readFeedRows(request: FeedRequest, viewer: Viewer, q: Queryable = db()): Promise<Page<PostRow>> {
  const limit = Math.min(Math.max(Math.trunc(request.limit ?? defaultPageSize), 1), maxDepth);
  const period = request.sort === 'top' ? (request.period ?? defaultPeriod) : 'all';
  const decoded = decodeCursor(request.cursor);
  const cursor = decoded && decoded.sort === request.sort && decoded.period === period ? decoded : null;
  if (!viewer && (request.feed === 'subscribed' || request.feed === 'moderating')) return { items: [], next: null };

  const followed = viewer && request.feed === 'subscribed' ? await followedCommunities(q, viewer) : undefined;
  if (followed?.length === 0) return { items: [], next: null };

  const asOf = cursor?.asOf ?? Date.now();
  const reading: Reading = {
    q,
    feed: request.feed,
    sort: request.sort,
    period,
    viewer,
    asOf,
    cursor,
    scope: request.scope,
    followed,
    nsfw: request.nsfw,
  };
  // Every page reads the pins again, at its first page's clock, to leave the same ones out of its rows.
  const pins = request.pinned ? await readPinned(reading) : [];
  const lead = cursor ? [] : pins;
  const keys = await readKeys({ ...reading, without: pins.map(({ id }) => id) }, limit + 1);
  const page = keys.slice(0, limit);
  const last = page.at(-1);
  const next = keys.length > limit && last ? encodeCursor(cursorAfter(last, request.sort, period, asOf)) : null;
  if (page.length === 0) return { items: lead, next: null };

  const rows = await q
    .select()
    .from(posts)
    .where(
      inArray(
        posts.id,
        page.map(({ id }) => id),
      ),
    );
  const byId = new Map<string, PostRow>(rows.map((row) => [row.id, row]));
  return { items: [...lead, ...page.flatMap(({ id }) => byId.get(id) ?? [])], next };
}

/**
 * At most this many pinned posts lead a feed. Lemmy sets no cap: its pins are the first key of the list's own
 * order, so they take the first page's places and each post shows once.
 */
export const maxPinned = 5;

/**
 * A list's pinned posts, newest post first, at most `maxPinned`: on Home and Local a site admin's pins
 * (featured_local), on a community's scope its own (featured_community); none for any other list. Each passes the
 * list's own conditions (`listed`, at its clock), so a removed or deleted post, one past a block, a gate, the API's
 * NSFW choice or a closed community stays out, and Local keeps only the pins Local would list. No sort or period
 * applies: a pin leads every sort.
 */
async function readPinned(reading: Reading): Promise<PostRow[]> {
  const { feed, scope } = reading;
  const pin = scope
    ? 'communityId' in scope && eq(posts.featuredCommunity, true)
    : (feed === 'all' || feed === 'local') && eq(posts.featuredLocal, true);
  if (!pin) return [];
  return reading.q
    .select()
    .from(posts)
    .where(and(...listed(reading), pin))
    .orderBy(newestFirst, desc(posts.id))
    .limit(maxPinned);
}

/**
 * The posts among `ids` that the All feed would show `viewer` now, as views in the order asked: a browser's
 * recently viewed posts (web: routes/index/-feed/recent.ts). The feed's own conditions (`visible`) decide, so a
 * deleted or removed post, one in a closed community, one past a block or a blocked peer, and a flagged one for
 * a viewer without a 16+ declaration are left out as if they did not exist; a post that is shown is withheld as
 * in a feed (postViews). Duplicates are read once.
 */
export async function readPostsById(ids: readonly Uuid[], viewer: Viewer, q: Queryable = db()): Promise<PostView[]> {
  const asked = [...new Set(ids)];
  if (asked.length === 0) return [];
  const rows = await q
    .select()
    .from(posts)
    .where(and(inArray(posts.id, asked), ...visible('all', viewer, Date.now())));
  const byId = new Map<string, PostRow>(rows.map((row) => [row.id, row]));
  return postViews(
    asked.flatMap((id) => byId.get(id) ?? []),
    viewer,
    q,
  );
}

/**
 * readFeed in one read-only snapshot: its key queries (Hot's two among them), its rows and their context all
 * see the data as it stood when the read began, so a read of many rows (a feed's address at depth, up to
 * `maxDepth`) is one read of its range. The feed routes read through this; a community page reads one page.
 */
export const readFeedSnapshot = (request: FeedRequest, viewer: Viewer): Promise<Page<PostView>> =>
  db().transaction((q) => readFeed(request, viewer, q), { isolationLevel: 'repeatable read', accessMode: 'read only' });
