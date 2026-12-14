import { inArray, sql, type SQL } from 'drizzle-orm';
import type { NsfwChoice } from '../communities/gate.ts';
import { actors } from '../db/tables/actors.ts';
import { posts } from '../db/tables/content.ts';
import { ageDeclarations } from '../identity/tables.ts';
import type { FeedPredicate } from '../registry/types.ts';

/**
 * C10, the NSFW gate in every feed: sensitive and NSFL posts, and every post of a sensitive or
 * NSFL community, are "never shown to logged-out or undeclared users". A signed-in viewer sees
 * them only with a 16+ declaration (age_declarations, written at sign-up), and the page then
 * puts them behind "show". The post page and postViews enforce the same rule per post
 * (posts/read.ts), so a list that forgets this predicate still withholds the content.
 *
 * The community is tested through a correlated subquery on its primary key, so posts keep the
 * index lane C1 sorts them by; the alias keeps it clear of any actors join in the feed query.
 */
/** A post flagged sensitive or NSFL, itself or through its community. */
const flaggedPost = sql`(${posts.sensitive} or ${posts.nsfl} or exists (
  select 1 from ${actors} as gated_community
  where gated_community.id = ${posts.communityId} and (gated_community.sensitive or gated_community.nsfl)
))`;

export const feedPredicate: FeedPredicate = {
  name: 'nsfw-gate',
  where(viewer) {
    return ageClear(flaggedPost, viewer);
  },
};

/**
 * The posts a Hide NSFW choice shows (communities/gate.ts): every one under Show always (no
 * condition), else those not flagged and those of a community opened with Show once. Applied on
 * top of the age gate above, never instead of it, so it only ever narrows what a viewer sees.
 */
export function shownByChoice(nsfw: NsfwChoice): SQL | undefined {
  if (nsfw.always) return undefined;
  const clear = sql`not ${flaggedPost}`;
  return nsfw.once.length === 0 ? clear : sql`(${clear} or ${inArray(posts.communityId, [...nsfw.once])})`;
}

/**
 * The gate itself, over any `flagged` expression (a post's flags above, a community's own
 * elsewhere): true when it is not flagged, or when the viewer declared 16+. Signed out, only what
 * is not flagged.
 */
export function ageClear(flagged: SQL, viewer: { actorId: string } | null): SQL {
  const clear = sql`not ${flagged}`;
  if (!viewer) return clear;
  return sql`(${clear} or exists (select 1 from ${ageDeclarations} where ${ageDeclarations.actorId} = ${viewer.actorId}))`;
}
