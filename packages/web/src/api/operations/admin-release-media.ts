import { releaseQuarantined } from '@peblish/core/mediascan/review';
import { MediaParams, ReleaseBody } from '@peblish/schema/api/admin-media';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { storableAt } from './_write-input.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/media/quarantine/{mediaId}/release',
  scope: 'admin:media',
  summary: 'Release a quarantined image as a false match, with a note saying why.',
  params: MediaParams,
  body: ReleaseBody,
  status: 204,
  handle: async ({ caller, params, body }) => {
    unwrap(await releaseQuarantined(caller.principal, { mediaId: params.mediaId, note: storableAt('body.note', body.note.trim()) }));
  },
});
