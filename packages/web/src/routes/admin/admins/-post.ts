import { grantAdminAs, revokeAdminAs } from '@peblish/core/admins/service';
import { attempt } from '@peblish/core/identity/throttle';
import { type } from 'arktype';
import { forbidden, formSession, principalOf, readForm, sameOrigin } from '../../../server/auth.ts';
import { adminPaths } from '../../../shell/paths.ts';
import { readReason } from '../../modlog/-act.ts';
import { type AdminsError, asAdminsError } from './-shared.ts';

// POST /admin/admins: Make admin (`grant`) and Remove or Step down (`revoke`), each with the acting
// admin's current authenticator code. 303 back to the tab: on success with the outcome in the query
// (?granted=<name>, ?removed=<name>; a step-down goes to the modlog, since the tab is no longer
// theirs); on a refusal with ?error=<code> and the query that opens the same card again. The code
// is read from the body only and never put in an address, so a refused card comes back empty.
// Each post spends the acting account's 'admin-role' budget before core is asked, refused or not:
// a wrong code here never counts towards the sign-in lockout (core identity/current-code.ts).

const Body = type({
  intent: "'grant' | 'revoke'",
  person: 'string.uuid',
  /** The handle Make admin's card was opened for, to open it again after a refusal. */
  'handle?': 'string <= 400',
  'code?': 'string <= 64',
  'reason?': 'string',
});

const back = (query: Record<string, string>) => `${adminPaths.admins}?${new URLSearchParams(query)}`;

export async function handleAdminsPost(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return forbidden();
  const { session, reply } = await formSession(request);
  if (!session) return reply({ redirect: `/auth/sign-in?redirect=${encodeURIComponent(adminPaths.admins)}` });
  const body = Body(await readForm(request));
  if (body instanceof type.errors) return reply({ redirect: back({ error: 'form.invalid' }) });
  const reopen: Record<string, string> = body.intent === 'grant' ? (body.handle ? { person: body.handle } : {}) : { remove: body.person };
  const refuse = (error: AdminsError) => reply({ redirect: back({ ...reopen, error }) });
  const reason = readReason(body.reason);
  if (reason === undefined) return refuse('form.invalid');
  if (!(await attempt('admin-role', { id: session.view.userId })).allowed) return refuse('rate.limited');

  const principal = principalOf(session.view);
  const input = { code: body.code, reason: body.intent === 'grant' ? null : reason };
  const done =
    body.intent === 'grant' ? await grantAdminAs(principal, body.person, input) : await revokeAdminAs(principal, body.person, input);
  if (!done.ok) return refuse(asAdminsError(done.reason));
  if (body.intent === 'revoke' && body.person === session.view.actorId) return reply({ redirect: '/modlog' });
  return reply({ redirect: back(body.intent === 'grant' ? { granted: body.person } : { removed: body.person }) });
}
