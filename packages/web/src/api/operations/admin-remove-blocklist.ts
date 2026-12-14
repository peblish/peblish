import { removeFromBlocklist } from '@peblish/core/mediascan/list';
import { BlocklistParams } from '@peblish/schema/api/admin-media';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'DELETE',
  path: '/admin/media/blocklist/{id}',
  scope: 'admin:media',
  summary: 'Take a hash off the blocklist; images already quarantined or blocked under it stay as they are.',
  params: BlocklistParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await removeFromBlocklist(caller.principal, params.id));
  },
});
