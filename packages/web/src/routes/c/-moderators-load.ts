import { authorize } from '@peblish/core/authz/authorize';
import { readCommunityPage, type PageModerator } from '@peblish/core/communities/page';
import { findCommunityId } from '@peblish/core/communities/read';
import { labelActors } from '@peblish/core/modlog/describe';
import type { Authority } from '@peblish/schema/authz';
import { Uuid } from '@peblish/schema/ids';
import { avatarInitial } from '@peblish/ui/components/avatar-initial.ts';
import { createServerFn } from '@tanstack/react-start';
import { getRequestHeader, setResponseStatus } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { negotiateLocale } from '../../i18n/negotiate.ts';
import { translate } from '../../i18n/translate.ts';
import { pageSession, principalOf } from '../../server/auth.ts';
import { input } from '../../server/input.ts';
import { dateText } from './-format.ts';

// /c/<handle>/mods's data (a server function): who moderates a community this server hosts, for its
// moderators, owners and site admins, and whether the viewer may add and remove them (an owner or a site admin,
// as core's community.set_moderator). The page's POST is c/-moderators-post.ts.

export type ModeratorRow = {
  id: string;
  handle: string;
  initial: string;
  owner: boolean;
  you: boolean;
  /** "Added 2 Jun 2025" (a moderator) or "Since 2 Jun 2025" (an owner), in the request's locale. */
  note: string;
  /** Whether the viewer may remove them: a manager, and the row neither an owner's nor their own (core's rule). */
  removable: boolean;
};

export type ModeratorsData =
  | { status: 'missing' }
  | { status: 'signed-out' }
  | { status: 'refused'; reason: string }
  | {
      status: 'ok';
      handle: string;
      /** An owner or a site admin: Add and Remove. A plain moderator reads the list. */
      canManage: boolean;
      moderators: ModeratorRow[];
      /** What the address says just happened, with the person's handle: ?added=<id> or ?removed=<id>. */
      done: { kind: 'added' | 'removed'; handle: string } | null;
    };

const refused = (reason: string): ModeratorsData => {
  setResponseStatus(403);
  return { status: 'refused', reason };
};

export const loadModerators = createServerFn({ method: 'GET' })
  .validator(input(type({ handle: 'string', 'added?': 'string', 'removed?': 'string' })))
  .handler(async ({ data }): Promise<ModeratorsData> => {
    const session = await pageSession();
    const id = await findCommunityId(data.handle);
    if (!id) return { status: 'missing' };
    if (!session) return { status: 'signed-out' };
    const viewer = { actorId: session.view.actorId, siteRole: session.view.siteRole };
    const page = await readCommunityPage({ id }, viewer);
    if (!page) return { status: 'missing' };
    if (!page.actor.local) return refused('community.not_local');
    // Who may open it is who may edit the community: its owners, its moderators and site admins.
    const decision = await authorize('community.update', principalOf(session.view), { communityId: id });
    if (!decision.ok) return refused(decision.reason);
    const canManage = managesModerators(decision.grant.authority);
    const locale = negotiateLocale(getRequestHeader('accept-language'));
    const moderators = moderatorRows(page.moderators, viewer.actorId, canManage, (owner, since) =>
      translate(locale, 'communities', owner ? 'mods.since' : 'mods.addedOn', { date: dateText(locale, since) }),
    );
    return { status: 'ok', handle: data.handle, canManage, moderators, done: await doneOf(data, moderators) };
  });

/** Who may add and remove moderators is who core's community.set_moderator lets through: a site admin or an owner. */
export const managesModerators = (authority: Authority): boolean =>
  authority.kind === 'site-admin' || (authority.kind === 'local-role' && authority.role === 'owner');

/** The page's rows: Owner and You marked, and Remove where core would allow it (a manager, never an owner's row or their own). */
export function moderatorRows(
  list: readonly Pick<PageModerator, 'actor' | 'role' | 'since'>[],
  viewerId: string,
  canManage: boolean,
  note: (owner: boolean, since: string) => string,
): ModeratorRow[] {
  return list.map(({ actor, role, since }) => {
    const owner = role === 'owner';
    const you = actor.id === viewerId;
    return {
      id: actor.id,
      handle: actor.handle,
      initial: avatarInitial(actor.handle, '?'),
      owner,
      you,
      note: note(owner, since),
      removable: canManage && !owner && !you,
    };
  });
}

/** The person ?added= or ?removed= names, as the notice says it; an added person must be among the moderators now, a removed one not. */
async function doneOf(
  { added, removed }: { added?: string | undefined; removed?: string | undefined },
  rows: readonly ModeratorRow[],
): Promise<{ kind: 'added' | 'removed'; handle: string } | null> {
  const kind = added !== undefined ? 'added' : removed !== undefined ? 'removed' : null;
  const id = added ?? removed;
  if (!kind || id === undefined || Uuid(id) instanceof type.errors) return null;
  if (rows.some((row) => row.id === id) !== (kind === 'added')) return null;
  const label = (await labelActors([id])).get(id);
  return label ? { kind, handle: label.handle } : null;
}
