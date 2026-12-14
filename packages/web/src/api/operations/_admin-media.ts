import type { HashRow, Person } from '@peblish/core/mediascan/overview';
import type { BlockedHash } from '@peblish/schema/api/admin-media';
import { blockCategories } from '@peblish/schema/api/admin-media';
import type { PersonRef } from '@peblish/schema/api/refs';
import { refuse } from '../problem.ts';

/** The Media tab writes a person as `@name@host`; the API as a PersonRef. */
export const mediaPerson = (person: Person): PersonRef | null =>
  person && { id: person.id, handle: person.handle.replace(/^@/, ''), local: person.local };

export function blockedHash(row: HashRow): typeof BlockedHash.infer {
  const category = blockCategories.find((known) => known === row.category);
  // The column holds only these categories (core's blockCategories).
  if (!category) refuse('api.internal');
  return { id: row.id, sha256: row.sha256, category, reason: row.reason, addedAt: row.addedAt, addedBy: mediaPerson(row.addedBy) };
}
