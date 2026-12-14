import type { ActingPrincipal, Principal } from '@peblish/schema/authz';
import { customCodeFields, customCodeFits, customCodeKey, customCodeText, type CustomCodeField } from '@peblish/schema/custom-code';
import type { RefusalReason } from '@peblish/schema/refusal';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { adminReader } from '../authz/admin-read.ts';
import { authorize } from '../authz/authorize.ts';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { siteSettings } from '../db/tables/site.ts';
import { refusedAsResult } from '../identity/result.ts';
import { writeModlog } from '../modlog/write.ts';
import { storable } from '../storable.ts';
import { defineMutation } from '../tx/mutation.ts';

// Custom code (the admin Custom code tab): a header, a footer and CSS, each a JSON string in its own
// site_settings row (custom.header, custom.footer, custom.css), outside the settings contract as Google's row
// is, so the Settings page, /api/v1 and settings.updated never carry them. Stored exactly as pasted (only CRLF
// becomes LF), up to 256 KB of UTF-8 each. Any admin with two-factor on (settings.update) changes them; each
// change is one public modlog row naming the field, with its text before and after, which only admins are shown
// (web routes/modlog/-custom-code.ts; the API never sends a row's changes). The web server sends them with the
// pages they apply to (web server/custom-code.ts).

/**
 * Whether the server sends custom code at all: PEBLISH_CUSTOM_CODE=off on the web service (deploy/README.md) stops
 * it on every page, without touching what is stored, so code that breaks the site can be taken off it and fixed.
 */
export const customCodeOn = (): boolean => process.env.PEBLISH_CUSTOM_CODE !== 'off';

const keys = customCodeFields.map(customCodeKey);
const fieldOf = (key: string) => customCodeFields.find((field) => customCodeKey(field) === key);

/** Each field's text, '' when it has none (or its row holds anything but a string). */
export type CustomCode = Record<CustomCodeField, string>;

const empty = (): CustomCode => ({ header: '', footer: '', css: '' });

/** The three fields as stored. */
export async function readCustomCode(q: Queryable = db()): Promise<CustomCode> {
  const rows = await q
    .select({ key: siteSettings.key, value: siteSettings.value })
    .from(siteSettings)
    .where(inArray(siteSettings.key, keys));
  const code = empty();
  for (const { key, value } of rows) {
    const field = fieldOf(key);
    if (field && typeof value === 'string') code[field] = value;
  }
  return code;
}

/** Whether any field holds text, without reading the text: the shell asks on every page (web shell/data.ts). */
export async function customCodeSet(q: Queryable = db()): Promise<boolean> {
  const [row] = await q
    .select({ key: siteSettings.key })
    .from(siteSettings)
    .where(and(inArray(siteSettings.key, keys), ne(siteSettings.value, sql`'""'::jsonb`)))
    .limit(1);
  return row !== undefined;
}

/** One field as the admin tab shows it: its text, and who changed it last and when (null before any change). */
export type CustomCodeAdminField = { value: string; changedBy: string | null; changedAt: string | null };

/** The admin tab's view of the three fields; for an admin with two-factor only (adminReader). */
export async function customCodeAdmin(
  viewer: ActingPrincipal | null,
): Promise<{ ok: true; fields: Record<CustomCodeField, CustomCodeAdminField> } | { ok: false; reason: RefusalReason }> {
  const q = db();
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const rows = await q
    .select({ key: siteSettings.key, value: siteSettings.value, by: actors.name, at: siteSettings.updatedAt })
    .from(siteSettings)
    .leftJoin(actors, eq(actors.id, siteSettings.updatedBy))
    .where(inArray(siteSettings.key, keys));
  const fields = Object.fromEntries(
    customCodeFields.map((field) => [field, { value: '', changedBy: null, changedAt: null } satisfies CustomCodeAdminField]),
  ) as Record<CustomCodeField, CustomCodeAdminField>;
  for (const row of rows) {
    const field = fieldOf(row.key);
    if (field)
      fields[field] = {
        value: typeof row.value === 'string' ? row.value : '',
        changedBy: row.by,
        changedAt: new Date(row.at).toISOString(),
      };
  }
  return { ok: true, fields };
}

/**
 * Sets one field under a lock on its row's name, so two admins saving the same field take turns. Writes nothing
 * when the text is what is stored already. A change upserts the row (an emptied field keeps it, so the tab still
 * says who emptied it), writes one public modlog row (settings.update, everyone who reads the modlog sees that the
 * field changed) whose `changes` hold the field's key with its text before and after, for admins' eyes only, and
 * emits settings.custom_code_changed.
 */
export const changeCustomCode = defineMutation({
  action: 'settings.update',
  emits: ['settings.custom_code_changed'],
  recheck: true,
  async run(t, grant, input: { field: CustomCodeField; text: string }): Promise<{ changed: boolean }> {
    const key = customCodeKey(input.field);
    // The target comes from the grant: a settings.update grant for any other keys does not reach this row.
    if (grant.subject.keys.length !== 1 || grant.subject.keys[0] !== key)
      throw new TypeError(`changeCustomCode needs a grant for ${key} alone`);
    await t.db.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    const [row] = await t.db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, key));
    const before = typeof row?.value === 'string' ? row.value : '';
    if (before === input.text) return { changed: false };
    await t.db
      .insert(siteSettings)
      .values({ key, value: input.text, updatedBy: grant.actorId })
      .onConflictDoUpdate({ target: siteSettings.key, set: { value: input.text, updatedBy: grant.actorId, updatedAt: sql`now()` } });
    const modlogId = await writeModlog(t.db, grant, {
      community: null,
      target: null,
      reason: null,
      details: { changes: { [key]: { before, after: input.text } } },
    });
    await t.emit({ type: 'settings.custom_code_changed', v: 1, field: input.field, actorId: grant.actorId, modlogId });
    return { changed: true };
  },
});

/**
 * changeCustomCode for web: authorize first (an admin with two-factor on, as every settings write), so only an
 * admin learns whether the text is acceptable; then `custom_code.too_large` past 256 KB of UTF-8 and
 * `settings.invalid` for text the database cannot hold (a NUL).
 */
export async function changeCustomCodeAs(
  principal: Principal,
  field: CustomCodeField,
  value: string,
): Promise<{ ok: true; changed: boolean } | { ok: false; reason: RefusalReason | 'custom_code.too_large' }> {
  const decision = await authorize('settings.update', principal, { keys: [customCodeKey(field)] });
  if (!decision.ok) return decision;
  const text = customCodeText(value);
  if (!customCodeFits(text)) return { ok: false, reason: 'custom_code.too_large' };
  if (!storable.allows(text)) return { ok: false, reason: 'settings.invalid' };
  return refusedAsResult(() => changeCustomCode(decision.grant, { field, text }));
}
