import type { Uuid } from '@peblish/schema/ids';
import type { ActorRef } from '@peblish/schema/views';
import { eq, inArray } from 'drizzle-orm';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { instances } from '../db/tables/instances.ts';
import { actorRef } from '../directory/ref.ts';
import { shownPins } from './shown.ts';

/**
 * The owner's pinned communities in their shown order (shown.ts), each at the place the moves
 * take and answer, counting from 0. A pin the sidebar does not show is left out. Owner-only.
 */
export async function pinnedCommunities(ownerId: Uuid, q: Queryable = db()): Promise<{ community: ActorRef; position: number }[]> {
  const shown = (await shownPins(q, ownerId)).filter((pin) => pin.shown);
  if (shown.length === 0) return [];
  const rows = await q
    .select({
      id: actors.id,
      apId: actors.apId,
      kind: actors.kind,
      name: actors.name,
      displayName: actors.displayName,
      local: actors.local,
      host: instances.domain,
    })
    .from(actors)
    .innerJoin(instances, eq(instances.id, actors.instanceId))
    .where(
      inArray(
        actors.id,
        shown.map((pin) => pin.communityId),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, actorRef(row)]));
  return shown.flatMap((pin, position) => {
    const community = byId.get(pin.communityId);
    return community ? [{ community, position }] : [];
  });
}
