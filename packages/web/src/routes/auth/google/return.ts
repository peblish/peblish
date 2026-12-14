import { finishGoogle } from '@peblish/core/identity/google';
import { localHandles } from '@peblish/core/identity/handles';
import { createFileRoute } from '@tanstack/react-router';
import { formSession, safeRedirect } from '../../../server/auth.ts';
import { afterProof } from '../-proven.ts';

// Google's return (core googleReturnPath, the redirect URI registered with Google): a top-level GET from
// Google's site, which the SameSite=Lax google_state cookie still comes with. A sign-in trip ends signed in (or
// at the two-factor step), at Finish your account, or at the Google page with what went wrong; a link trip from
// settings goes back to the address it named. Always a 303: nothing here renders.
export const Route = createFileRoute('/auth/google/return')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const query = {
          state: url.searchParams.get('state') ?? undefined,
          code: url.searchParams.get('code') ?? undefined,
          error: url.searchParams.get('error') ?? undefined,
        };
        const { session, reply } = await formSession(request);
        const outcome = await finishGoogle({
          query,
          headers: request.headers,
          session: session && { userId: session.view.userId, sessionId: session.sessionId },
        });
        const { origin } = await localHandles();
        if (outcome.kind === 'linked')
          return reply({ redirect: safeRedirect(outcome.redirect ?? undefined, origin), cookies: outcome.cookies });
        if (outcome.kind === 'refused') {
          // The trip's redirect and invite stay in the address, so a retry and "Sign in another way" carry them.
          const redirect = outcome.redirect ? safeRedirect(outcome.redirect, origin) : '/';
          const keep = { redirect: redirect === '/' ? undefined : redirect, invite: outcome.invite ?? undefined };
          return reply({ error: outcome.reason, back: '/auth/google', keep, cookies: outcome.cookies });
        }
        return afterProof(request, outcome, '/auth/google');
      },
    },
  },
});
