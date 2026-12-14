import { holdQuarantined } from '@peblish/core/mediascan/review';
import { HoldBody, MediaParams } from '@peblish/schema/api/admin-media';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { storableAt } from './_write-input.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/media/quarantine/{mediaId}/hold',
  scope: 'admin:media',
  summary: "Record an authority's hold on an image's evidence until a date; only an AFP hold keeps the bytes.",
  params: MediaParams,
  body: HoldBody,
  status: 204,
  handle: async ({ caller, params, body }) => {
    unwrap(
      await holdQuarantined(caller.principal, {
        mediaId: params.mediaId,
        authority: body.authority,
        reference: storableAt('body.reference', body.reference),
        until: new Date(body.until),
      }),
    );
  },
});
