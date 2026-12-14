import { revokeInviteAs } from '@peblish/core/registration/invites';
import { InviteParams } from '@peblish/schema/api/admin-registration';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/invites/{id}/revoke',
  scope: 'admin:registration',
  summary: 'Revoke an invite; it stays listed, as revoked.',
  params: InviteParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await revokeInviteAs(caller.principal, params.id));
  },
});
