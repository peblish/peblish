import { hostBlocked } from '@peblish/core/resolve/blocked';
import { ageGated, findHeld, heldHostBlocked, pointsHere } from '@peblish/core/resolve/local';
import type { Held, Lookup, ResolveError } from '@peblish/core/resolve/outcome';
import { parseLookup } from '@peblish/core/resolve/parse';
import { resolverOf, type Resolver } from '@peblish/core/resolve/who';
import { readSetting } from '@peblish/core/settings/read';
import { resolveLookup } from '@peblish/federation/resolve/web';
import { Resolved, ResolveBody } from '@peblish/schema/api/resolve';
import { spendActionBudget } from '../budget.ts';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { refMaker } from './_account.ts';

// POST /resolve: the website's resolve form (routes/resolve/-resolve.ts resolveForm) as an
// operation, in its order, cheapest first: who asks, a lookup that parses, a blocked host, what
// this server already holds (answered with no count and no fetch), an address of its own, the
// pause switch, the resolve budget, then the lookup; what is held or found then passes the age
// gate and its own host's blocks.

const badLookup = () =>
  refuse('form.invalid', { errors: [{ path: 'body.q', message: 'must be !community@host, @person@host, name@host or an https link' }] });

/** Ends with the resolver's code as the API's: a lookup it will not fetch is a bad `q`, an unnamed failure resolve.failed. */
function refuseResolve(error: ResolveError): never {
  if (error === 'input.invalid') return badLookup();
  if (error === 'generic') return refuse('resolve.failed');
  return refuse(error);
}

const hostOf = (lookup: Lookup): string => (lookup.kind === 'handle' ? lookup.host : new URL(lookup.url).host);

/** `held` as a reference, unless it is age-gated and the account has not declared 16+ (not there for it), or on a host this server or the account blocks. */
async function shown(held: Held, who: Resolver): Promise<Resolved> {
  if (!who.declared && (await ageGated(held))) return refuse('target.not_found');
  if (await heldHostBlocked(held, who.actorId)) return refuseResolve('instance.blocked');
  if (held.kind === 'post') return { kind: 'post', postId: held.postId };
  if (held.kind === 'comment') return { kind: 'comment', postId: held.postId, commentId: held.commentId };
  const refs = await refMaker();
  return held.kind === 'community'
    ? { kind: 'community', community: refs.community(held.actor) }
    : { kind: 'person', person: refs.person(held.actor) };
}

export const operation = defineOperation({
  method: 'POST',
  path: '/resolve',
  scope: 'read',
  outbound: true,
  summary:
    "Finds a community, person, post or comment on another server by handle or https link, as the website's resolve page does, and answers what it is here. Needs a verified email; a lookup that goes out spends the account's resolve budget.",
  body: ResolveBody,
  response: Resolved,
  handle: async ({ caller, body }) => {
    const who = unwrap(await resolverOf(caller.principal));
    const lookup = parseLookup(body.q);
    if (!lookup) return badLookup();
    if (await hostBlocked(hostOf(lookup))) return refuseResolve('instance.blocked');
    const held = await findHeld(lookup);
    if (held) return shown(held, who);
    if (await pointsHere(lookup)) return refuse('target.not_found');
    if (!(await readSetting('inbox.enabled'))) return refuseResolve('resolve.paused');
    await spendActionBudget(caller, 'resolve');
    const found = await resolveLookup(lookup);
    if (found.ok) return shown(found.found, who);
    // The resolver refuses a post in a sensitive community for everyone; to an account that has not declared 16+ it is not there.
    return refuseResolve(found.error === 'content.nsfw_rejected' && !who.declared ? 'target.not_found' : found.error);
  },
});
