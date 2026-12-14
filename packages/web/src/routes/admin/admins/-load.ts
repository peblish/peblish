import { adminCandidate, listAdmins, type AdminCandidate, type AdminRow } from '@peblish/core/admins/read';
import { labelActors } from '@peblish/core/modlog/describe';
import { redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { setResponseStatus } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { pageSession, principalOf } from '../../../server/auth.ts';
import { input } from '../../../server/input.ts';
import { adminPaths } from '../../../shell/paths.ts';
import { type Access, accessOf } from '../settings/-access.ts';

export type AdminsData =
  | { access: Exclude<Access, 'ok'> }
  | {
      access: 'ok';
      /** The viewer's own actor: their row offers Step down instead of Remove. */
      me: string;
      admins: AdminRow[];
      /** The person the form asked about, or the handle asked after that nobody here has. */
      candidate: AdminCandidate | { missing: string } | null;
      /** What the last post did, when the list bears it out: the new admin is in it, the removed one is not. */
      done: { kind: 'granted' | 'removed'; handle: string } | null;
    };

export const loadAdmins = createServerFn({ method: 'GET' })
  .validator(input(type({ 'person?': 'string', 'granted?': 'string.uuid', 'removed?': 'string.uuid' })))
  .handler(async ({ data }): Promise<AdminsData> => {
    const session = await pageSession();
    if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: adminPaths.admins } });
    const access = accessOf(session);
    if (access !== 'ok') {
      setResponseStatus(403);
      return { access };
    }
    // Core checks admin standing again; a refusal here (two-factor turned off since) is the same denial.
    const principal = principalOf(session.view);
    const listed = await listAdmins(principal);
    if (!listed.ok) {
      setResponseStatus(403);
      return { access: 'not-admin' };
    }
    const base = { access: 'ok' as const, me: session.view.actorId, admins: listed.admins, done: await doneOf(listed.admins, data) };
    const handle = data.person?.trim();
    if (!handle) return { ...base, candidate: null };
    const found = await adminCandidate(principal, handle);
    if (!found.ok) {
      setResponseStatus(403);
      return { access: 'not-admin' };
    }
    return { ...base, candidate: found.candidate ?? { missing: handle } };
  });

/** The banner after a grant or removal, or null when the address names one the list does not bear out. */
async function doneOf(
  admins: AdminRow[],
  data: { granted?: string; removed?: string },
): Promise<Extract<AdminsData, { access: 'ok' }>['done']> {
  if (data.granted) {
    const admin = admins.find((row) => row.person.id === data.granted);
    return admin ? { kind: 'granted', handle: admin.person.handle } : null;
  }
  if (data.removed && !admins.some((row) => row.person.id === data.removed)) {
    const label = (await labelActors([data.removed])).get(data.removed);
    return label?.local ? { kind: 'removed', handle: label.handle } : null;
  }
  return null;
}
