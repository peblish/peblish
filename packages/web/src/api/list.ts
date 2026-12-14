import { listLimit } from '@peblish/schema/api/wire';
import type { Type } from 'arktype';
import { refuse } from './problem.ts';

// Lists: the query takes `cursor` and `limit` (@peblish/schema/api/wire listQuery), the answer
// is Page(Item). A cursor is opaque to clients: base64url of a small JSON value the operation
// chooses (the last row's sort key and id, say), checked against a shape when it comes back.

/** The page size the caller asked for, or the default. */
export const pageLimit = (query: { limit?: number }): number => query.limit ?? listLimit.default;

export const encodeCursor = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The cursor's value, null without one; a cursor that does not decode to `shape` is a 422 on query.cursor. */
export function decodeCursor<T>(shape: Type<T>, cursor: string | undefined) {
  if (cursor === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    value = undefined;
  }
  if (!shape.allows(value))
    refuse('form.invalid', { errors: [{ path: 'query.cursor', message: 'must be a cursor from an earlier page' }] });
  return value;
}

/**
 * A page from up to `limit + 1` rows (fetch one more than the page holds): the first `limit`,
 * and a cursor from the last of them when the extra row shows more follow.
 */
export function pageOf<Row>(rows: Row[], limit: number, cursorOf: (row: Row) => unknown): { items: Row[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last !== undefined ? encodeCursor(cursorOf(last)) : null };
}
