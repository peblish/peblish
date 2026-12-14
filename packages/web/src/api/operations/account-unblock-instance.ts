import { removeBlockAs } from '@peblish/core/blocks/actions';
import { HostParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { instanceIdOf } from './_account-instances.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/account/blocks/instances/{host}',
  scope: 'account:write',
  summary: "Lifts the account's block of an instance; lifting one that is not there changes nothing.",
  params: HostParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await removeBlockAs(caller.principal, { kind: 'instance', instanceId: await instanceIdOf(params.host) }));
  },
});
