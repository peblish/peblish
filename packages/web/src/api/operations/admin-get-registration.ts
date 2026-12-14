import { adminRegistrationOverview } from '@peblish/core/registration/settings';
import { RegistrationOverview } from '@peblish/schema/api/admin-registration';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/registration',
  scope: 'admin:read',
  summary: 'Whether sign-up is on, the cap on accounts and how many accounts count toward it.',
  response: RegistrationOverview,
  handle: async ({ caller }) => {
    const { enabled, cap, accounts } = unwrap(await adminRegistrationOverview(caller.principal));
    return { enabled, cap, accounts };
  },
});
