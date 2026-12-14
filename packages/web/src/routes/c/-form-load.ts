import { authorize } from '@peblish/core/authz/authorize';
import { communityCreateAccess } from '@peblish/core/communities/create';
import { findCommunityId, readCommunity } from '@peblish/core/communities/read';
import { membersCanCreateCommunities } from '@peblish/core/communities/member-create';
import { createServerFn } from '@tanstack/react-start';
import { setResponseStatus } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { pageSession, principalOf } from '../../server/auth.ts';
import { emptyValues, type FormValues } from './-form.ts';
import { input } from '../../server/input.ts';

// What the community form pages load (server functions). A signed-out viewer is sent to sign in
// by the route; a viewer who may not use the form sees the reason in place, with status 403.

export type FormData =
  | { status: 'signed-out' }
  | { status: 'refused'; reason: string }
  | { status: 'missing' }
  | {
      status: 'ok';
      handle: string | null;
      initial: FormValues;
      /** A new community that only site admins may create now (`communities.member_create` off); false for an edit. */
      adminOnly: boolean;
    };

const refused = (reason: string): FormData => {
  setResponseStatus(403);
  return { status: 'refused', reason };
};

/** /c/new: a site admin with two-factor on, or a member core lets create on this session (communityCreateAccess). */
export const loadNewCommunity = createServerFn({ method: 'GET' }).handler(async (): Promise<FormData> => {
  const session = await pageSession();
  if (!session) return { status: 'signed-out' };
  const access = await communityCreateAccess(principalOf(session.view), session.sessionId);
  if (!access.ok) return refused(access.reason);
  return { status: 'ok', handle: null, initial: emptyValues, adminOnly: !(await membersCanCreateCommunities()) };
});

/** /c/<handle>/edit: the owner, a moderator or a site admin of a community of this server. */
export const loadEditCommunity = createServerFn({ method: 'GET' })
  .validator(input(type({ handle: 'string' })))
  .handler(async ({ data }): Promise<FormData> => {
    const session = await pageSession();
    const id = await findCommunityId(data.handle);
    const community = id ? await readCommunity({ id }) : null;
    if (!id || !community) return { status: 'missing' };
    if (!session) return { status: 'signed-out' };
    if (!community.actor.local) return refused('community.not_local');
    const decision = await authorize('community.update', principalOf(session.view), { communityId: id });
    if (!decision.ok) return refused(decision.reason);
    return {
      status: 'ok',
      handle: data.handle,
      adminOnly: false,
      initial: {
        name: community.actor.name,
        displayName: community.actor.displayName ?? '',
        description: community.summaryMd ?? '',
        rules: community.rules.map((rule) => ({ title: rule.title, body: rule.bodyMd ?? '' })),
        languages: community.languages,
        sensitive: community.sensitive,
        nsfl: community.nsfl,
        restricted: community.postingRestrictedToMods,
        discoverable: community.discoverable,
        indexable: community.indexable,
      },
    };
  });
