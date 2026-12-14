import type { ModlogEntry } from '@peblish/schema/modlog';
import { customCodeFields, customCodeKey, type CustomCodeField } from '@peblish/schema/custom-code';

/**
 * A custom code change (core settings/custom-code.ts): the field it names, for everyone who sees the row. Its text
 * before and after goes to admins only: in full on the one-entry view; a list says where to find it ('entry'),
 * since each side may be 256 KB.
 */
export type CustomCodeChange = { field: CustomCodeField; changes?: { before: string; after: string } | 'entry' };

/** Who reads the line, as far as a custom code change goes: an admin or not, on one entry or a list. */
export type Reader = { admin: boolean; single: boolean };

/** A settings.update row that changed one custom code field, as `reader` may see it; undefined for any other row. */
export function customCodeChange(entry: Pick<ModlogEntry, 'action' | 'details'>, reader: Reader): CustomCodeChange | undefined {
  const changes = entry.details.changes;
  if (entry.action !== 'settings.update' || !changes) return undefined;
  const [key, ...more] = Object.keys(changes);
  const field = customCodeFields.find((name) => more.length === 0 && customCodeKey(name) === key);
  const change = key === undefined ? undefined : changes[key];
  if (!field || !change) return undefined;
  if (!reader.admin) return { field };
  if (!reader.single) return { field, changes: 'entry' };
  const { before, after } = change;
  return { field, changes: { before: typeof before === 'string' ? before : '', after: typeof after === 'string' ? after : '' } };
}
