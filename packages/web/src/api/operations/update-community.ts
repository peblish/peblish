import { updateCommunityAs } from '@peblish/core/communities/update';
import { CommunityEdit } from '@peblish/schema/api/communities';
import { Id } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';

/** Text left blank is none, as the community form sends it (routes/c/-form.ts toPatch). */
const textOrNull = (text: string | null | undefined) => (text === undefined ? undefined : text?.trim() || null);

export const operation = defineOperation({
  method: 'PATCH',
  path: '/communities/{id}',
  scope: 'communities:write',
  summary:
    'Edits a local community the account owns or moderates, with the fields its form offers but uploads: a key that is sent replaces the stored value, one left out stays. Anyone else is refused.',
  params: type({ '+': 'reject', id: Id }),
  body: CommunityEdit,
  status: 204,
  handle: async ({ caller, params, body }) => {
    // An edit that names no field would still log and federate one; it is a mistake, not an edit.
    if (Object.keys(body).length === 0) refuse('form.invalid', { errors: [{ path: 'body', message: 'must name a field to change' }] });
    const { postingRestricted, displayName, description, rules, ...flags } = body;
    const patch = {
      ...flags,
      ...(postingRestricted !== undefined && { postingRestrictedToMods: postingRestricted }),
      ...(displayName !== undefined && { displayName: textOrNull(displayName) }),
      ...(description !== undefined && { description: textOrNull(description) }),
      ...(rules && { rules: rules.map((rule) => ({ title: rule.title, body: textOrNull(rule.body) ?? null })) }),
    };
    // Core decides who may edit (the owner or a moderator; a site admin only through the website)
    // and judges every field again: one it will not take is community.invalid, a 422.
    unwrap(await updateCommunityAs(caller.principal, params.id, patch));
  },
});
