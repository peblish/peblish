import type { ActingPrincipal } from '@peblish/schema/authz';
import { db, type Queryable } from '../db/read.ts';
import type { Result } from '../identity/result.ts';
import { denyUnlessAdmin } from './actions/settings.ts';
import { siteBanned } from './principal.ts';

/**
 * Who may read what only the admin pages show: the admin writes' own test (a principal that
 * claims admin, whose login is still an admin with two-factor on), and, as a write's recheck
 * would add, not site-banned. Null is a signed-out caller. Read plain: a read takes no locks.
 */
export async function adminReader(viewer: ActingPrincipal | null, q: Queryable = db()): Promise<Result<object>> {
  if (!viewer) return { ok: false, reason: 'auth.required' };
  const denied = await denyUnlessAdmin(viewer, q, false);
  if (denied && !denied.ok) return denied;
  if (await siteBanned(q, viewer.actorId)) return { ok: false, reason: 'auth.site_banned' };
  return { ok: true };
}
