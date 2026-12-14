import type { Uuid } from '@peblish/schema/ids';
import { and, eq } from 'drizzle-orm';
import { freshModerator } from '../authz/roles.ts';
import type { NsfwChoice } from '../communities/gate.ts';
import { db as readDb, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { posts } from '../db/tables/content.ts';
import { instances } from '../db/tables/instances.ts';
import { communityModerators } from '../db/tables/moderation.ts';
import type { Viewer } from '../posts/read.ts';
import { readProfile, type Profile } from './read.ts';

/** Where the card was opened: the post of its row, or of its comment, whose community Ban is about. */
export type CardPlace = { post: Uuid; comment?: Uuid | undefined };

/**
 * A person for their hover card: the profile page's own reader (readProfile) for the same viewer.
 * Null where the page shows no profile: an unknown handle, a deleted account (the page shows only
 * its notice) and a person the viewer blocks, directly or through their instance (the page leads
 * with its notice and lists nothing). With `at` and a signed-in viewer, `moderated` is the row's
 * community when the viewer moderates it now (the ban form the post page offers them); it says
 * nothing about anyone but the viewer, so the post needs no gate of its own here.
 */
export async function readPersonForCard(
  handle: string,
  viewer: Viewer,
  nsfw: NsfwChoice,
  at: CardPlace | null,
  q: Queryable = readDb(),
): Promise<{ profile: Profile; moderated: { id: Uuid; handle: string } | null } | null> {
  const profile = await readProfile(handle, viewer, q, nsfw);
  if (!profile || profile.state === 'deleted' || profile.blocked !== null) return null;
  return { profile, moderated: at && viewer ? await moderatedAt(q, at.post, viewer.actorId) : null };
}

/** The community of `postId` when `viewerId` moderates it now, else null. */
async function moderatedAt(q: Queryable, postId: Uuid, viewerId: Uuid): Promise<{ id: Uuid; handle: string } | null> {
  const [community] = await q
    .select({ id: actors.id, name: actors.name, local: actors.local, host: instances.domain })
    .from(posts)
    .innerJoin(actors, eq(actors.id, posts.communityId))
    .innerJoin(instances, eq(instances.id, actors.instanceId))
    .innerJoin(
      communityModerators,
      and(eq(communityModerators.communityId, actors.id), eq(communityModerators.moderatorId, viewerId), freshModerator),
    )
    .where(eq(posts.id, postId));
  return community ? { id: community.id, handle: community.local ? community.name : `${community.name}@${community.host}` } : null;
}
