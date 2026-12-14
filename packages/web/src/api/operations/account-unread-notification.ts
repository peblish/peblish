import { markNotificationAs } from '@peblish/core/notifications/service';
import { TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/notifications/{id}/read',
  scope: 'account:write',
  summary: "Marks one of the account's notifications unread again.",
  params: TargetParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await markNotificationAs(caller.principal, params.id, false));
  },
});
