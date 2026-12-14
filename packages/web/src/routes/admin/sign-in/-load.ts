import { googleAdmin, type GoogleAdminView } from '@peblish/core/identity/google-config';
import { redirect } from '@tanstack/react-router';
import { setResponseStatus } from '@tanstack/react-start/server';
import { pageSession, principalOf } from '../../../server/auth.ts';
import { type Access, accessOf } from '../settings/-access.ts';

export type SignInData = { access: Exclude<Access, 'ok'> } | { access: 'ok'; google: GoogleAdminView };

/**
 * The Sign-in tab's and its Google page's data, inside their server functions: signed out goes to
 * sign in and back to `path`; signed in but not an admin whose session passed two-factor gets the
 * denial, answered as a 403 (as the other admin tabs do). Core checks admin standing again.
 */
export async function signInData(path: string): Promise<SignInData> {
  const session = await pageSession();
  if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: path } });
  const access = accessOf(session);
  if (access !== 'ok') {
    setResponseStatus(403);
    return { access };
  }
  const read = await googleAdmin(principalOf(session.view));
  if (!read.ok) {
    setResponseStatus(403);
    return { access: 'not-admin' };
  }
  return { access: 'ok', google: read.google };
}
