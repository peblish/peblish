import { pageOf } from '../list.ts';
import { positionOf, refMaker } from './_mod.ts';

// What the account operations (account-*.ts) share. Each acts on the caller's own account only:
// core takes `caller.principal` (or its actor id), and no path, query or body names an account.

export { positionOf, refMaker };

/**
 * A page of core rows that each carry their position (the last row's time as Postgres prints it,
 * and an id): read `limit + 1`, answer the first `limit` mapped by `item`, with the next cursor.
 */
export function pageOfPositions<Row extends { position: { at: string; id: string } }, Item>(
  rows: Row[],
  limit: number,
  item: (row: Row) => Item,
): { items: Item[]; nextCursor: string | null } {
  const page = pageOf(rows, limit, (row) => ({ at: row.position.at, id: row.position.id }));
  return { items: page.items.map(item), nextCursor: page.nextCursor };
}
