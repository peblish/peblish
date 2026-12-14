import { listSiteBans, siteBanCandidate, type SiteBanRow } from '@peblish/core/bans/read';
import type { ActorRef } from '@peblish/schema/views';
import { redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { setResponseStatus } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { pageSession, principalOf } from '../../../server/auth.ts';
import { adminPaths } from '../../../shell/paths.ts';
import { type Access, accessOf } from '../settings/-access.ts';
import { input } from '../../../server/input.ts';

export type BansData =
  | { access: Exclude<Access, 'ok'> }
  | {
      access: 'ok';
      bans: SiteBanRow[];
      /** The person the form asked about: found, with the counts a ban would remove, or the handle asked after that nobody holds. */
      candidate: { person: ActorRef; counts: { posts: number; comments: number }; banned: boolean } | { missing: string } | null;
    };

export const loadBans = createServerFn({ method: 'GET' })
  .validator(input(type({ 'person?': 'string' })))
  .handler(async ({ data }): Promise<BansData> => {
    const session = await pageSession();
    if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: adminPaths.bans } });
    // Signed in but not an admin whose session passed two-factor: the denial copy, answered as a 403 (as the report queue does).
    const access = accessOf(session);
    if (access !== 'ok') {
      setResponseStatus(403);
      return { access };
    }
    // Core checks admin standing again; a refusal here (two-factor turned off since) is the same denial.
    const principal = principalOf(session.view);
    const listed = await listSiteBans(principal);
    if (!listed.ok) {
      setResponseStatus(403);
      return { access: 'not-admin' };
    }
    const { bans } = listed;
    const handle = data.person?.trim();
    if (!handle) return { access: 'ok', bans, candidate: null };
    const found = await siteBanCandidate(principal, handle);
    if (!found.ok) {
      setResponseStatus(403);
      return { access: 'not-admin' };
    }
    return { access: 'ok', bans, candidate: found.candidate ?? { missing: handle } };
  });
