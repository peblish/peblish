import type { NsfwChoice } from '@peblish/core/communities/gate';
import { localHandles } from '@peblish/core/identity/handles';
import { labelActors } from '@peblish/core/modlog/describe';
import type { Viewer } from '@peblish/core/posts/read';
import { readModerates } from '@peblish/core/profiles/moderates';
import { readProfile, type Profile } from '@peblish/core/profiles/read';
import type { Person } from '@peblish/schema/api/people';
import type { Uuid } from '@peblish/schema/ids';
import { refuse } from '../problem.ts';
import { present, readSite } from './_read-site.ts';

// What the person operations share. Core reads a profile by handle only, so an id is first
// turned into the handle it stands for. `nsfw` is the caller's choice (nsfwOf): unless it shows
// NSFW to a declared account, the comment count, the lists and the communities the person
// moderates leave out what is flagged, as the profile page does for a browser that never chose to
// show it. The post count is the profile's, which counts flagged posts for a declared account.

/** The profile a handle names, or a refusal as not found (an unknown handle, a community, the instance actor). */
export async function profileOf(handle: string, viewer: NonNullable<Viewer>, nsfw: NsfwChoice): Promise<Profile> {
  // The API writes a local person as name@<this host>; core reads a local one by the bare name.
  const { host } = await localHandles();
  const own = handle.toLowerCase().endsWith(`@${host}`) ? handle.slice(0, -(host.length + 1)) : handle;
  return (await readProfile(own, viewer, undefined, nsfw)) ?? refuse('target.not_found');
}

/** The profile of the person with this id. */
export async function profileById(id: Uuid, viewer: NonNullable<Viewer>, nsfw: NsfwChoice): Promise<Profile> {
  const label = (await labelActors([id])).get(id);
  if (!label || (label.kind !== 'Person' && label.kind !== 'Service')) return refuse('target.not_found');
  const profile = await profileOf(label.handle, viewer, nsfw);
  // Two remote accounts can share a name in different case: the handle must lead back to this one.
  return profile.actor.id === id ? profile : refuse('target.not_found');
}

/** Whether the profile page lists the person's activity: not for a deleted account, nor someone the caller blocks. */
export const activityShown = (profile: Profile) => profile.state === 'live' && profile.blocked === null;

/** The profile as GET /people/{id} answers it. */
export async function personOf(profile: Profile, viewer: NonNullable<Viewer>, nsfw: NsfwChoice): Promise<Person> {
  const [site, moderates] = await Promise.all([
    readSite(),
    activityShown(profile) ? readModerates(profile.actor.id, viewer, undefined, nsfw) : { communities: [], more: false },
  ]);
  const content = { kind: 'actor', id: profile.actor.id, apId: profile.actor.apId } as const;
  return present({
    ...site.person(profile.actor),
    apId: profile.actor.apId,
    avatar: site.absolute(site.renderer.image(profile.iconUrl, content)),
    bio: site.body(profile.bio, content, 'bio'),
    joinedAt: profile.joinedAt,
    postCount: profile.counts.posts,
    commentCount: profile.counts.comments,
    admin: profile.badges.admin,
    moderator: profile.badges.moderator,
    bot: profile.badges.bot,
    deleted: profile.state === 'deleted',
    refreshedAt: profile.home?.refreshedAt ?? undefined,
    moderates: moderates.communities.map(site.community),
  });
}
