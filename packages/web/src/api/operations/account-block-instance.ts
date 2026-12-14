import { addBlockAs } from '@peblish/core/blocks/actions';
import { HostParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { instanceIdOf } from './_account-instances.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/account/blocks/instances/{host}',
  scope: 'account:write',
  summary:
    "Blocks an instance by host: everything held here from it is hidden from the account, and follows of its communities end. This server's own host cannot be blocked. Blocking twice changes nothing.",
  params: HostParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await addBlockAs(caller.principal, { kind: 'instance', instanceId: await instanceIdOf(params.host) }));
  },
});
