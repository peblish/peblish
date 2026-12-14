import type { ActingPrincipal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { authorize } from '../authz/authorize.ts';
import { refusedAsResult, type Result } from '../identity/result.ts';
import { type AdminChange, grantAdmin, revokeAdmin } from './mutations.ts';

// The Admins tab's writes: authorize, run the mutation, and answer with a result, whether the
// precheck, the recheck inside the transaction or the code check refused.

type Done = Result<{ modlogId: Uuid }>;

/** Makes `targetActorId` an admin. */
export async function grantAdminAs(principal: ActingPrincipal, targetActorId: Uuid, input: AdminChange): Promise<Done> {
  const decision = await authorize('admin.grant', principal, { targetActorId });
  if (!decision.ok) return decision;
  const done = await refusedAsResult(async () => ({ result: await grantAdmin(decision.grant, input) }));
  return done.ok ? done.result : done;
}

/** Removes `targetActorId` as an admin; the principal steps down when it is their own actor. */
export async function revokeAdminAs(principal: ActingPrincipal, targetActorId: Uuid, input: AdminChange): Promise<Done> {
  const decision = await authorize('admin.revoke', principal, { targetActorId });
  if (!decision.ok) return decision;
  const done = await refusedAsResult(async () => ({ result: await revokeAdmin(decision.grant, input) }));
  return done.ok ? done.result : done;
}
