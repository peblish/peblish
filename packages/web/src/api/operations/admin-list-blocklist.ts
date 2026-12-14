import { mediaOverview } from '@peblish/core/mediascan/overview';
import { BlocklistView } from '@peblish/schema/api/admin-media';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { blockedHash } from './_admin-media.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/media/blocklist',
  scope: 'admin:read',
  summary: 'The blocked image hashes, newest first (the latest 500).',
  response: BlocklistView,
  handle: async ({ caller }) => ({ items: unwrap(await mediaOverview(caller.principal)).hashes.map(blockedHash) }),
});
