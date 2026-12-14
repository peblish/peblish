import { markAllNotificationsReadAs } from '@peblish/core/notifications/service';
import { ReadAll } from '@peblish/schema/api/account-notifications';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { present } from './_read-site.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/account/notifications/read-all',
  scope: 'account:write',
  summary:
    "Marks every one of the account's notifications read, as the inbox's Mark all read does; answers how many and the batch that undoes it (POST /account/notifications/read-all/undo).",
  response: ReadAll,
  handle: async ({ caller }) => {
    const { count, batch } = unwrap(await markAllNotificationsReadAs(caller.principal));
    return present({ count, batch });
  },
});
