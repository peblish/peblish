import { undoMarkAllReadAs } from '@peblish/core/notifications/service';
import { Restored, UndoReadAll } from '@peblish/schema/api/account-notifications';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/account/notifications/read-all/undo',
  scope: 'account:write',
  summary:
    'Undoes a Mark all read: exactly the notifications that batch marked, and that are still read from it, are unread again; answers how many.',
  body: UndoReadAll,
  response: Restored,
  handle: async ({ caller, body }) => {
    const { count } = unwrap(await undoMarkAllReadAs(caller.principal, body.batch));
    return { count };
  },
});
