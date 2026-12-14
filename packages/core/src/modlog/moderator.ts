import type { Principal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import type { Result } from '../identity/result.ts';
import { describeTargets, type ModlogLine } from './describe.ts';
import { readModlogPage } from './page.ts';
import { modlogViewer } from './viewer.ts';

export type ModeratorModlogRequest = {
  /** One of the communities they moderate; absent for all of them. */
  communityId?: Uuid;
  /** Action names, a name ending in ".*" for a prefix (groups.ts). */
  actions?: string[];
  /** A page's `next`. */
  cursor?: string;
  limit: number;
};

/**
 * The modlog of the communities `principal` moderates now, private rows included, newest first.
 * Someone who moderates nothing, or names a community they do not moderate, is refused
 * mod.moderator_required. Every row is one the modlog page would show them too.
 */
export async function readModeratorModlog(
  principal: Principal,
  request: ModeratorModlogRequest,
): Promise<Result<{ lines: ModlogLine[]; next: string | null }>> {
  const viewer = await modlogViewer(principal);
  if (!viewer) return { ok: false, reason: 'auth.required' };
  const { communityId, actions, cursor, limit } = request;
  if (viewer.moderates.length === 0 || (communityId && !viewer.moderates.includes(communityId)))
    return { ok: false, reason: 'mod.moderator_required' };
  const page = await readModlogPage(
    { limit, ...(communityId && { communityId }), ...(actions && { actions }), ...(cursor && { cursor }) },
    { viewer, within: viewer.moderates },
  );
  return { ok: true, lines: await describeTargets(page.entries, { viewer }), next: page.next };
}
