import type { ModInput } from '@peblish/schema/modlog';
import { eq } from 'drizzle-orm';
import type { Authorized } from '../authz/brand.ts';
import { postState } from '../authz/state.ts';
import { posts } from '../db/tables/content.ts';
import { writeModlog } from '../modlog/write.ts';
import { defineMutation, type MutationTx } from '../tx/mutation.ts';
import { isLocal, locked, moderationInput, vanished } from './shared.ts';

// Owned by lane AZ. Pins a post in its community (featured_community, scope 'community'), and a
// site admin's pin to Home and Local (featured_local, scope 'local'), which stays on this server:
// federation's relay sends only the community's.

type PinGrant = Authorized<'mod.pin'> | Authorized<'mod.unpin'> | Authorized<'mod.site_pin'> | Authorized<'mod.site_unpin'>;

async function setPinned(t: MutationTx<'mod.feature'>, grant: PinGrant, input: ModInput, scope: 'community' | 'local', pinned: boolean) {
  const { reason, activityApId, details } = moderationInput(input);
  const { postId } = grant.subject;
  const post = await postState(locked(t.db), postId);
  if (!post) throw vanished(`post ${postId}`);
  await t.db
    .update(posts)
    .set(scope === 'community' ? { featuredCommunity: pinned } : { featuredLocal: pinned })
    .where(eq(posts.id, postId));
  const modlogId = await writeModlog(t.db, grant, {
    community: post.community,
    target: { postId, apId: post.apId },
    reason,
    details,
    activityApId,
  });
  await t.emit({
    type: 'mod.feature',
    v: 1,
    modlogId,
    moderatorId: grant.actorId,
    local: isLocal(grant.principal),
    communityId: post.community.id,
    postId,
    targetApId: post.apId,
    scope,
    featured: pinned,
  });
  return { modlogId };
}

export const pinPost = defineMutation({
  action: 'mod.pin',
  emits: ['mod.feature'],
  recheck: true,
  run: (t, grant, input: ModInput) => setPinned(t, grant, input, 'community', true),
});

export const unpinPost = defineMutation({
  action: 'mod.unpin',
  emits: ['mod.feature'],
  recheck: true,
  run: (t, grant, input: ModInput) => setPinned(t, grant, input, 'community', false),
});

/** Pins a post to the top of Home and Local (a site admin's); its modlog row names the post's community. */
export const pinToHome = defineMutation({
  action: 'mod.site_pin',
  emits: ['mod.feature'],
  recheck: true,
  run: (t, grant, input: ModInput) => setPinned(t, grant, input, 'local', true),
});

export const unpinFromHome = defineMutation({
  action: 'mod.site_unpin',
  emits: ['mod.feature'],
  recheck: true,
  run: (t, grant, input: ModInput) => setPinned(t, grant, input, 'local', false),
});
