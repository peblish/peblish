import type { Principal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { ageOn, dateOfBirth } from '@peblish/schema/identity';
import { eq } from 'drizzle-orm';
import { authorize } from '../authz/authorize.ts';
import { db, type Queryable } from '../db/read.ts';
import { ageDeclarations } from '../identity/tables.ts';
import { refusedAsResult, type Result } from '../identity/result.ts';
import { defineMutation } from '../tx/mutation.ts';

/**
 * Records the grant holder's 16+ declaration. Declaring twice changes nothing and emits
 * nothing, so a repeated POST (a second tab, a retry) is harmless. The recheck refuses a
 * person site-banned since authorize() (auth.site_banned).
 */
export const declareAge = defineMutation({
  action: 'age.declare',
  emits: ['age.declared'],
  recheck: true,
  async run(t, grant) {
    const inserted = await t.db
      .insert(ageDeclarations)
      .values({ actorId: grant.actorId })
      .onConflictDoNothing()
      .returning({ actorId: ageDeclarations.actorId });
    if (inserted.length > 0) await t.emit({ type: 'age.declared', v: 1, actorId: grant.actorId });
    return { created: inserted.length > 0 };
  },
});

/**
 * age.declare for web: the date of birth is turned into an age here and dropped; only the
 * declaration is stored. A date that is not real (or is in the future) is `age.declaration_required`.
 */
export async function declareAgeAs(
  principal: Principal,
  form: { day: string; month: string; year: string },
  now = new Date(),
): Promise<Result<{ created: boolean }>> {
  const dob = dateOfBirth(form.day, form.month, form.year, now);
  const decision = await authorize('age.declare', principal, { age: dob ? ageOn(dob, now) : null });
  if (!decision.ok) return decision;
  return refusedAsResult(() => declareAge(decision.grant, undefined));
}

/** Whether the account declared 16+: the declaration every sensitive-content gate reads (gate.ts gateOf). */
export async function hasDeclaredAge(actorId: Uuid, q: Queryable = db()): Promise<boolean> {
  const rows = await q
    .select({ actorId: ageDeclarations.actorId })
    .from(ageDeclarations)
    .where(eq(ageDeclarations.actorId, actorId))
    .limit(1);
  return rows.length > 0;
}
