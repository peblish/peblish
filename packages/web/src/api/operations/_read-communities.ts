import type { NsfwChoice } from '@peblish/core/communities/gate';
import { communityGate, readCommunityPage } from '@peblish/core/communities/page';
import { findCommunityId } from '@peblish/core/communities/read';
import type { Viewer } from '@peblish/core/posts/read';
import type { Community } from '@peblish/schema/api/communities';
import type { Uuid } from '@peblish/schema/ids';
import { refuse } from '../problem.ts';
import { present, readSite } from './_read-site.ts';

// What the community operations share: the gate the community page applies first (a flagged
// community is open only to a declared account that asked for NSFW, nsfwOf), and the community as
// GET /communities/{id} answers it.

/** Refuses as not found unless the community is open to `viewer` under `nsfw`: unknown, deleted, removed and gated alike. */
export async function openCommunity(id: Uuid, viewer: NonNullable<Viewer>, nsfw: NsfwChoice): Promise<void> {
  if ((await communityGate(id, viewer, nsfw)) !== 'none') refuse('target.not_found');
}

/** The id a handle names; refuses as not found when it names none. */
export async function communityIdOf(handle: string): Promise<Uuid> {
  return (await findCommunityId(handle)) ?? refuse('target.not_found');
}

/** The community page's facts, after its gate. */
export async function readCommunity(id: Uuid, viewer: NonNullable<Viewer>, nsfw: NsfwChoice): Promise<Community> {
  await openCommunity(id, viewer, nsfw);
  // A remote summary's images stay inline here and are signed once, for this community, below (as the page does).
  const [page, site] = await Promise.all([readCommunityPage({ id }, viewer, undefined, { rewriteImageUrl: (url) => url }), readSite()]);
  if (!page) return refuse('target.not_found');
  const { actor } = page;
  const content = { kind: 'actor', id, apId: actor.apId } as const;
  return present({
    ...site.community(actor),
    apId: actor.apId,
    description: page.summaryMd
      ? site.body({ kind: 'markdown', source: page.summaryMd }, content)
      : page.summaryHtml
        ? site.body({ kind: 'html', html: page.summaryHtml, baseUrl: actor.apId }, content)
        : undefined,
    icon: site.absolute(site.renderer.image(page.iconUrl, content)),
    banner: site.absolute(site.renderer.image(page.bannerUrl, content)),
    sensitive: page.sensitive,
    nsfl: page.nsfl,
    postingRestricted: page.postingRestrictedToMods,
    subscribers: page.subscribers,
    postCount: page.postCount,
    createdAt: page.createdAt,
    refreshedAt: actor.local ? undefined : (page.fetchedAt ?? undefined),
    languages: page.languages,
    rules: page.rules.map((rule) =>
      present({
        title: rule.title,
        body: rule.bodyMd ? site.body({ kind: 'markdown', source: rule.bodyMd }, content, `rule-${rule.position}`) : undefined,
      }),
    ),
  });
}
