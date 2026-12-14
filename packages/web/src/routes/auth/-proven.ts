import { putFlash } from '@peblish/core/identity/flash';
import { localHandles } from '@peblish/core/identity/handles';
import type { Proven } from '@peblish/core/identity/proven';
import { currentSession } from '@peblish/core/identity/session';
import { completeSignIn } from '@peblish/core/identity/sign-in';
import { forwardedHeaders, respond, safeRedirect } from '../../server/auth.ts';
import { WIPED_FLASH, withQuery } from './-route.ts';

// Where a proven address leads, for every way of proving one: the emailed code (check.tsx), the
// emailed link (email.tsx) and Google's return (google/return.ts). Server handlers only: it imports core.

/**
 * The answer to a proof. A member is signed in here (a proof carries no session: `completeSignIn`
 * makes it, or the two-factor step for an account with two-factor on); a pre-claimed account
 * (`wiped`) passes /auth/signed-in, which says what was removed. A new address goes on to Finish
 * your account; one met while sign-up is off (Google; an emailed proof only when sign-up went off
 * after the mail, which otherwise carries no code) to the page that says sign-up is paused.
 * `back`: the page a refusal returns to.
 */
export async function afterProof(request: Request, proven: Proven, back: string): Promise<Response> {
  if (proven.kind === 'paused') {
    const paused = back.startsWith('/auth/google') ? '/auth/google?paused=yes' : '/auth/sign-up';
    return respond(request, { redirect: paused, cookies: proven.cookies });
  }
  const next = safeRedirect(proven.redirect ?? undefined, (await localHandles()).origin);
  const redirect = next === '/' ? undefined : next;
  if (proven.kind === 'new') return respond(request, { redirect: withQuery('/auth/finish', { redirect }), cookies: proven.cookies });
  const signed = await completeSignIn(proven.userId, forwardedHeaders(request));
  if (!signed.ok) return respond(request, { error: signed.reason, back, cookies: proven.cookies });
  const cookies = [...proven.cookies, ...signed.cookies];
  if (signed.twoFactor) return respond(request, { redirect: withQuery('/auth/two-factor', { redirect: next }), cookies });
  if (proven.wiped) {
    // The session just made, read back from its own cookie, holds the notice for its next page.
    const session = await currentSession(new Headers({ cookie: signed.cookies.map((cookie) => cookie.split(';')[0]).join('; ') }));
    if (session) {
      await putFlash(session.sessionId, WIPED_FLASH, 'yes');
      return respond(request, { redirect: withQuery('/auth/signed-in', { redirect }), cookies });
    }
  }
  return respond(request, { redirect: next, cookies });
}
