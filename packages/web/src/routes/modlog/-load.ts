import { findActorByHandle } from '@peblish/core/bans/read';
import { describeTargets, labelActors, type ActorLabel, type ModlogLine, type ModlogTarget } from '@peblish/core/modlog/describe';
import { actionGroups, isActionGroup, type ActionGroup } from '@peblish/core/modlog/groups';
import { modlogFacets, readModlogPage, type ModlogFacets } from '@peblish/core/modlog/page';
import { isStaff, modlogViewer } from '@peblish/core/modlog/viewer';
import { Uuid } from '@peblish/schema/ids';
import type { ModlogDetails, ModlogFilter } from '@peblish/schema/modlog';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { customCodeChange, type CustomCodeChange, type Reader } from './-custom-code.ts';
import { pageSession, principalOf } from '../../server/auth.ts';
import { requestNsfw } from '../c/-gate.ts';
import { input } from '../../server/input.ts';

// The modlog page's data (a server function: it runs on the server for a document request and
// over fetch for a client-side navigation). Who may see what is core's: public rows for
// everyone, private ones for admins and, in their own communities, for moderators.

export const pageSize = 50;

/** A filter value no row has. */
const nothing = '00000000-0000-0000-0000-000000000000';

export const ModlogSearch = type({
  /** One entry by id (a notice's "Statement of reasons"). */
  'entry?': 'string',
  'community?': 'string',
  'action?': 'string',
  'remote?': 'boolean',
  'cursor?': 'string',
});
export type ModlogSearch = typeof ModlogSearch.infer;

/** What the page draws of a row: the entry's plain fields and the few details it uses (the rest, such as settings changes, are not sent). */
export type LineView = Omit<ModlogLine, 'entry'> & {
  entry: Pick<ModlogLine['entry'], 'id' | 'action' | 'createdAt' | 'public' | 'reason' | 'reasonWithheld' | 'actorApId'> & {
    details: {
      expiresAt?: string | null;
      removeContent?: boolean;
      removedPosts?: number;
      removedComments?: number;
      role?: ModlogDetails['role'];
    };
  };
  customCode?: CustomCodeChange;
};
export type { CustomCodeChange, ModlogTarget };

export function lineView({ entry, ...rest }: ModlogLine, reader: Reader): LineView {
  const customCode = customCodeChange(entry, reader);
  return {
    ...rest,
    ...(customCode && { customCode }),
    entry: {
      id: entry.id,
      action: entry.action,
      createdAt: entry.createdAt,
      public: entry.public,
      reason: entry.reason,
      reasonWithheld: entry.reasonWithheld,
      actorApId: entry.actorApId,
      details: {
        ...(entry.details.expiresAt !== undefined && { expiresAt: entry.details.expiresAt }),
        ...(entry.details.removeContent !== undefined && { removeContent: entry.details.removeContent }),
        ...(entry.details.removedPosts !== undefined && { removedPosts: entry.details.removedPosts }),
        ...(entry.details.removedComments !== undefined && { removedComments: entry.details.removedComments }),
        ...(entry.details.role !== undefined && { role: entry.details.role }),
      },
    },
  };
}

export type ModlogData = {
  lines: LineView[];
  facets: Omit<ModlogFacets, 'communities'> & { communities: (ModlogFacets['communities'][number] & { label: ActorLabel | null })[] };
  total: number;
  from: number;
  next: string | null;
  /** What the address chose, as the page understood it. */
  chosen: {
    community: ActorLabel | null;
    communityHandle: string | null;
    group: ActionGroup | null;
    remote: boolean;
    cursor: boolean;
    entry: boolean;
  };
  /** An admin, or someone who moderates a community: the Moderator view line and the [mods only] legend. */
  staff: boolean;
  signedIn: boolean;
};

/** Whether an `entry` value can name a row: a malformed id is a 404 before anything is queried. */
export const modlogEntryValid = (entry: string): boolean => Uuid.allows(entry);

export const loadModlog = createServerFn({ method: 'GET' })
  .validator(input(ModlogSearch))
  .handler(async ({ data }): Promise<ModlogData> => {
    const session = await pageSession();
    const viewer = session ? await modlogViewer(principalOf(session.view)) : null;
    const community = data.community ? await findActorByHandle(data.community, 'Group') : null;
    const group = data.action && isActionGroup(data.action) ? data.action : null;
    const filter: ModlogFilter = {
      limit: pageSize,
      // The route answers 404 for an id that is not one (modlogEntryValid); called directly, it matches nothing.
      ...(data.entry ? { id: modlogEntryValid(data.entry) ? data.entry : nothing } : {}),
      // A community nobody holds matches nothing, rather than everything.
      ...(data.community ? { communityId: community?.id ?? nothing } : {}),
      ...(group ? { actions: [...actionGroups[group]] } : {}),
      ...(data.remote ? { remote: true } : {}),
      ...(data.cursor ? { cursor: data.cursor } : {}),
    };
    const [page, facets] = await Promise.all([readModlogPage(filter, { viewer }), modlogFacets(filter, { viewer })]);
    const [lines, labels] = await Promise.all([
      describeTargets(page.entries, { viewer, nsfw: requestNsfw() }),
      labelActors(facets.communities.map((row) => row.id)),
    ]);
    return {
      lines: lines.map((line) => lineView(line, { admin: viewer?.admin === true, single: Boolean(data.entry) })),
      facets: { ...facets, communities: facets.communities.map((row) => ({ ...row, label: labels.get(row.id) ?? null })) },
      total: page.total,
      from: page.from,
      next: page.next,
      chosen: {
        community: community && { id: community.id, handle: community.handle, local: community.local, host: new URL(community.apId).host },
        communityHandle: data.community ?? null,
        group,
        remote: data.remote === true,
        cursor: Boolean(data.cursor),
        entry: Boolean(data.entry),
      },
      staff: isStaff(viewer),
      signedIn: session !== null,
    };
  });
