import { updateProfileAs } from '@peblish/core/profiles/update';
import { ProfileEdit } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'PATCH',
  path: '/account/profile',
  scope: 'account:write',
  summary:
    "Edits the calling account's profile text: displayName (100 characters) and bio (Markdown, 2,000), each trimmed; empty or null clears a field, one left out stays.",
  body: ProfileEdit,
  status: 204,
  // The account is always the caller's own; core's profile.update refuses any other. A field core
  // will not take (too long once trimmed, or with U+0000) is its profile.invalid, a 422.
  handle: async ({ caller, body }) => {
    unwrap(await updateProfileAs(caller.principal, caller.principal.actorId, body));
  },
});
