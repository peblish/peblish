import type { ActingPrincipal } from '@peblish/schema/authz';
import { adminReader } from '../authz/admin-read.ts';
import { localHandles } from '../identity/handles.ts';
import { accountCount } from '../registration/settings.ts';
import { db } from '../db/read.ts';
import { readSettingsChecked } from './read.ts';

/**
 * What the admin settings page shows: every setting, the keys whose stored value was unreadable (shown at their
 * default), the accounts the cap counts, and this instance's host (the brand's fallback). For an admin only (adminReader).
 */
export async function settingsOverview(viewer: ActingPrincipal | null) {
  const q = db();
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const [{ values, unreadable }, accounts, { host }] = await Promise.all([readSettingsChecked(q), accountCount(q), localHandles()]);
  return { ok: true as const, values, unreadable, accounts, host };
}
