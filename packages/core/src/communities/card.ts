import { blockOf } from '../blocks/predicate.ts';
import { db as readDb, type Queryable } from '../db/read.ts';
import type { Viewer } from '../posts/read.ts';
import type { NsfwChoice } from './gate.ts';
import { communityGate, readCommunityPage, type CommunityPage } from './page.ts';
import { findCommunityId } from './read.ts';

/**
 * A community for its hover card: the community page's own reader for the same viewer, behind the
 * page's gate. Null where the page would refuse (unknown, deleted or removed, NSFW the viewer may not
 * see) and for a community the viewer blocks, directly or through its instance: the page shows that
 * one only beside its notice, which a card has no room for. The caller keeps only what the card
 * shows. Remote summaries keep their images inline (the caller signs them once, as the page does).
 */
export async function readCommunityForCard(
  handle: string,
  viewer: Viewer,
  nsfw: NsfwChoice,
  q: Queryable = readDb(),
): Promise<CommunityPage | null> {
  const id = await findCommunityId(handle, q);
  if (!id || (await communityGate(id, viewer, nsfw, q)) !== 'none') return null;
  if (viewer && (await blockOf(q, viewer.actorId, id))) return null;
  return readCommunityPage({ id }, viewer, q, { rewriteImageUrl: (url) => url });
}
