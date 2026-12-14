import type { Principal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authUser } from '../db/tables/auth.ts';
import { ageDeclarations } from '../identity/tables.ts';

// Who may have this server look an address up on another server. The website's resolve form and
// the API ask this first, before parsing what was typed: a visitor, or an account whose email is
// unverified, would have the server fetch any address for them.

export type Resolver = { actorId: Uuid; declared: boolean };

/**
 * The person a lookup is for, or why they may not ask for one: signed out (or not a live local
 * person) is `auth.required`, an unverified email `auth.email_unverified`. `declared` is their
 * 16+ declaration, which decides whether something age-gated that is found is shown to them.
 */
export async function resolverOf(
  principal: Principal,
  q: Queryable = db(),
): Promise<({ ok: true } & Resolver) | { ok: false; reason: 'auth.required' | 'auth.email_unverified' }> {
  if (principal.kind !== 'local') return { ok: false, reason: 'auth.required' };
  const [row] = await q
    .select({ emailVerified: authUser.emailVerified, declared: sql<boolean>`${ageDeclarations.actorId} is not null` })
    .from(actors)
    .innerJoin(authUser, eq(authUser.id, actors.userId))
    .leftJoin(ageDeclarations, eq(ageDeclarations.actorId, actors.id))
    .where(and(eq(actors.id, principal.actorId), isNull(actors.deletedAt)));
  if (!row) return { ok: false, reason: 'auth.required' };
  if (!row.emailVerified) return { ok: false, reason: 'auth.email_unverified' };
  return { ok: true, actorId: principal.actorId, declared: row.declared };
}
