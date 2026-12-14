import { findActorByHandle } from '@peblish/core/bans/read';
import { setModeratorAs } from '@peblish/core/communities/moderators';
import { findCommunityId } from '@peblish/core/communities/read';
import { labelActors } from '@peblish/core/modlog/describe';
import { Uuid } from '@peblish/schema/ids';
import { type } from 'arktype';
import { forbidden, formSession, principalOf, readForm, sameOrigin } from '../../server/auth.ts';
import { moderatorsPath } from '../../shell/paths.ts';
import { wantsJson } from './-reply.ts';

// POST /c/<handle>/mods (server only): an owner or a site admin adds a moderator by exact handle, or removes
// one. Core decides each change (community.set_moderator): never an owner, never yourself, never someone banned
// from the community. Without scripts it answers 303 to the page with what happened in its query (?added=<id>,
// ?removed=<id>, or ?error=<code> with the typed ?person=); hydrated it answers JSON.

const Body = type({ intent: "'add' | 'remove'", person: 'string <= 400' });

/** A web-only refusal beside core's: no Person by the handle typed. */
export const PERSON_NOT_FOUND = 'person.not_found';

/** POST /c/<handle>/mods: add a moderator by handle (`person` as typed) or remove one (`person`, their id). */
export async function postModerators(request: Request, handle: string): Promise<Response> {
  if (!sameOrigin(request)) return forbidden();
  const page = moderatorsPath(handle);
  const { session } = await formSession(request);
  const headers = new Headers();
  for (const cookie of session?.setCookies ?? []) headers.append('set-cookie', cookie);
  const json = wantsJson(request);
  const answer = (
    outcome: { ok: true; kind: 'added' | 'removed'; id: string; handle: string } | { ok: false; error: string; typed?: string },
  ) => {
    if (json) {
      headers.set('content-type', 'application/json');
      const body = outcome.ok ? { ok: true, done: { kind: outcome.kind, handle: outcome.handle } } : { error: outcome.error };
      return new Response(JSON.stringify(body), { status: outcome.ok ? 200 : 400, headers });
    }
    const query = outcome.ok
      ? new URLSearchParams({ [outcome.kind]: outcome.id })
      : new URLSearchParams({ error: outcome.error, ...(outcome.typed !== undefined && { person: outcome.typed }) });
    headers.set('location', `${page}?${query}`);
    return new Response(null, { status: 303, headers });
  };
  if (!session) {
    if (json) return answer({ ok: false, error: 'auth.required' });
    return new Response(null, { status: 303, headers: { location: `/auth/sign-in?redirect=${encodeURIComponent(page)}` } });
  }
  const form = Body(await readForm(request));
  if (form instanceof type.errors) return answer({ ok: false, error: 'generic' });
  const communityId = await findCommunityId(handle);
  if (!communityId) return new Response(null, { status: 404 });
  const principal = principalOf(session.view);

  if (form.intent === 'add') {
    const typed = form.person.trim();
    const person = await findActorByHandle(typed, 'Person');
    if (!person) return answer({ ok: false, error: PERSON_NOT_FOUND, typed });
    const result = await setModeratorAs(principal, { communityId, actorId: person.id, role: 'moderator' });
    if (!result.ok) return answer({ ok: false, error: result.reason, typed });
    return answer({ ok: true, kind: 'added', id: person.id, handle: person.handle });
  }
  if (Uuid(form.person) instanceof type.errors) return answer({ ok: false, error: 'target.not_found' });
  const result = await setModeratorAs(principal, { communityId, actorId: form.person, role: null });
  if (!result.ok) return answer({ ok: false, error: result.reason });
  const label = (await labelActors([form.person])).get(form.person);
  return answer({ ok: true, kind: 'removed', id: form.person, handle: label?.handle ?? '' });
}
