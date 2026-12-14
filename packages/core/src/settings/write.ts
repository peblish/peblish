import type { Principal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { siteSettings as contract, type SiteSettingKey, type SiteSettingValue } from '@peblish/schema/site-settings';
import { type } from 'arktype';
import { eq, sql } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import { authorize } from '../authz/authorize.ts';
import { siteSettings } from '../db/tables/site.ts';
import { refusedAsResult, type Result } from '../identity/result.ts';
import { writeModlog } from '../modlog/write.ts';
import { defineMutation } from '../tx/mutation.ts';
import { Refused } from '../tx/refused.ts';
import { storable } from '../storable.ts';

/** Some keys of the site settings contract, each with a value of that key's type. */
export type SettingsPatch = { [K in SiteSettingKey]?: SiteSettingValue<K> };

const isKey = (key: string): key is SiteSettingKey => Object.hasOwn(contract, key);

// A host as instances.domain stores it: lowercase labels, an optional port for lab hosts.
const DOMAIN = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/;

/**
 * The value as stored: text trimmed, and the trusted instances as lowercase, unique domains.
 * What cannot be normalised passes through for the contract schema to refuse.
 */
function normalised(key: SiteSettingKey, value: unknown): unknown {
  if (typeof value === 'string') return value.trim();
  if (key === 'modlog.trusted_instances' && Array.isArray(value))
    return [...new Set(value.map((entry) => (typeof entry === 'string' ? entry.trim().toLowerCase() : entry)))];
  return value;
}

/** The revision of the banner stored now: its own where it still has a readable one, else 0. */
const lastRevision = (stored: unknown) => {
  const revision = typeof stored === 'object' && stored !== null && 'revision' in stored ? stored.revision : 0;
  return Number.isSafeInteger(revision) && Number(revision) >= 0 ? Number(revision) : 0;
};

/** Whether every string in `value` is one the database can store (storable.ts): a jsonb value holds no NUL either. */
const storableDeep = (value: unknown): boolean =>
  typeof value === 'string'
    ? storable.allows(value)
    : typeof value === 'object' && value !== null
      ? Object.values(value).every(storableDeep)
      : true;

/** The first patched key (in sorted order) that is unknown or whose value fails its contract, else each key with its stored value. */
function check(patch: SettingsPatch): { invalid: string } | { entries: [SiteSettingKey, unknown][] } {
  const entries: [SiteSettingKey, unknown][] = [];
  for (const key of Object.keys(patch).sort()) {
    if (!isKey(key)) return { invalid: key };
    const value = normalised(key, patch[key]);
    if (contract[key].schema(value) instanceof type.errors || !storableDeep(value)) return { invalid: key };
    if (key === 'modlog.trusted_instances' && !(value as string[]).every((domain) => DOMAIN.test(domain))) return { invalid: key };
    entries.push([key, value]);
  }
  return { entries };
}

const checked = (patch: SettingsPatch) => {
  const result = check(patch);
  return 'entries' in result ? result.entries : null;
};

/** The first key of a patch that settings.update would refuse with settings.invalid, for a form to mark; null when all pass. */
export const invalidSetting = (patch: SettingsPatch): string | null => {
  const result = check(patch);
  return 'invalid' in result ? result.invalid : null;
};

/**
 * Changes site settings: the only writer of `site_settings` but for Google sign-in's own row (identity/google-config.ts). The keys come from the grant's
 * subject, in sorted order so two admins saving at once take their locks the same way round;
 * a key with no row first gets its default (on conflict do nothing), so there is always a row
 * to lock. Locking the row waits for a kill-switch reader that holds it FOR SHARE (a write in
 * flight, see media/settings.ts and registration/settings.ts), and a reader that comes later
 * sees the new value. A patch that changes nothing writes nothing. A change writes one modlog
 * row (settings.update, no community or target, not public) with each changed key's value
 * before and after, and settings.updated, in the same transaction. `site.banner` is the
 * exception to both: whatever `revision` the patch names, the stored one is raised by one on
 * every save, so a banner save always writes. A grant whose subject names
 * `values` (the import turning the federation switch off) writes exactly those values.
 */
export const updateSettings = defineMutation({
  action: 'settings.update',
  emits: ['settings.updated'],
  recheck: true,
  async run(t, grant, patch: SettingsPatch) {
    const entries = checked(patch);
    const keys = new Set(grant.subject.keys);
    if (!entries || entries.length !== keys.size || !entries.every(([key]) => keys.has(key)))
      throw new Refused('settings.update', 'settings.invalid');
    const { values } = grant.subject;
    if (values && !entries.every(([key, value]) => Object.hasOwn(values, key) && isDeepStrictEqual(values[key], value)))
      throw new Refused('settings.update', 'settings.invalid');
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const [key, value] of entries) {
      await t.db.insert(siteSettings).values({ key, value: contract[key].default }).onConflictDoNothing();
      // The banner is published rather than set: every save raises its revision under the row's
      // lock, a save that repeats the last one too, so two admins never share a revision and a
      // browser that dismissed the last one shows it again.
      const publish = key === 'site.banner';
      // A key that already has the value is left alone without taking its lock, so saving the
      // other fields of a form does not wait on a reader that holds one of them.
      const [current] = await t.db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, key));
      if (!publish && current && isDeepStrictEqual(current.value, value)) continue;
      const [row] = await t.db
        .select({ value: siteSettings.value })
        .from(siteSettings)
        .where(eq(siteSettings.key, key))
        .for('no key update');
      if (!row) continue;
      // A stored value that fails the contract (readers show the default in its place, read.ts) is replaced like
      // any other; the log says it was unreadable rather than keep content nothing has checked.
      const readable = !(contract[key].schema(row.value) instanceof type.errors);
      const after = publish ? { ...contract['site.banner'].schema.assert(value), revision: lastRevision(row.value) + 1 } : value;
      if (!publish && isDeepStrictEqual(row.value, after)) continue;
      await t.db
        .update(siteSettings)
        .set({ value: after, updatedBy: grant.actorId, updatedAt: sql`now()` })
        .where(eq(siteSettings.key, key));
      changes[key] = { before: readable ? row.value : { unreadable: true }, after };
    }
    const changed = Object.keys(changes).filter(isKey);
    if (changed.length === 0) return { changed, modlogId: null };
    const modlogId = await writeModlog(t.db, grant, { community: null, target: null, reason: null, details: { public: false, changes } });
    await t.emit({ type: 'settings.updated', v: 1, keys: changed, actorId: grant.actorId, modlogId });
    return { changed, modlogId };
  },
});

/**
 * settings.update for web: authorize first, so only an admin with two-factor learns whether
 * a value is acceptable, then `settings.invalid` for an unknown key or a bad value, and write.
 */
export async function updateSettingsAs(
  principal: Principal,
  patch: SettingsPatch,
): Promise<Result<{ changed: SiteSettingKey[]; modlogId: Uuid | null }>> {
  const decision = await authorize('settings.update', principal, { keys: Object.keys(patch).sort() });
  if (!decision.ok) return decision;
  if (!checked(patch)) return { ok: false, reason: 'settings.invalid' };
  return refusedAsResult(() => updateSettings(decision.grant, patch));
}
