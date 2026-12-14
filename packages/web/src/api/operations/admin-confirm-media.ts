import { confirmQuarantined } from '@peblish/core/mediascan/review';
import { ConfirmBody, ConfirmResult, MediaParams } from '@peblish/schema/api/admin-media';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { storableAt } from './_write-input.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/media/quarantine/{mediaId}/confirm',
  scope: 'admin:media',
  summary: 'Confirm a quarantined image: block it, purge its bytes unless a hold keeps them, and optionally remove the posts that show it.',
  params: MediaParams,
  body: ConfirmBody,
  response: ConfirmResult,
  handle: async ({ caller, params, body }) => {
    const { removedPosts, refusedPosts } = unwrap(
      await confirmQuarantined(caller.principal, {
        mediaId: params.mediaId,
        removePosts: body.removePosts ?? false,
        note: storableAt('body.note', body.note?.trim() || null),
      }),
    );
    return { removedPosts, refusedPosts };
  },
});
