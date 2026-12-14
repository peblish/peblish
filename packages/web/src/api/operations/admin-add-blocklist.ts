import { addToBlocklist } from '@peblish/core/mediascan/list';
import { readBlockedHash } from '@peblish/core/mediascan/overview';
import { BlocklistAdded, BlocklistAddBody } from '@peblish/schema/api/admin-media';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { blockedHash } from './_admin-media.ts';
import { storableAt } from './_write-input.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/media/blocklist',
  scope: 'admin:media',
  summary: 'Block an image by its SHA-256; stored copies are quarantined at once and later uploads are caught.',
  body: BlocklistAddBody,
  status: 201,
  response: BlocklistAdded,
  handle: async ({ caller, body }) => {
    const added = unwrap(
      await addToBlocklist(caller.principal, {
        value: body.sha256,
        category: body.category,
        reason: storableAt('body.reason', body.reason?.trim() || null),
      }),
    );
    const { hash } = unwrap(await readBlockedHash(caller.principal, added.entryId));
    if (!hash) return refuse('target.not_found');
    return { entry: blockedHash(hash), quarantined: added.quarantined };
  },
});
