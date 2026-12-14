import { pageQuarantine } from '@peblish/core/mediascan/overview';
import { QuarantineList } from '@peblish/schema/api/admin-media';
import { ListQuery } from '@peblish/schema/api/wire';
import { pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { mediaPerson } from './_admin-media.ts';
import { positionOf } from './_mod.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/media/quarantine',
  scope: 'admin:read',
  summary: 'The quarantined images waiting for a decision, newest first, a page at a time: facts about each, never the image.',
  query: ListQuery,
  response: QuarantineList,
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const after = positionOf(query.cursor);
    const page = pageOf(unwrap(await pageQuarantine(caller.principal, { after, limit })).quarantine, limit, (row) => row.position);
    return {
      nextCursor: page.nextCursor,
      items: page.items.map((row) => ({
        mediaId: row.mediaId,
        evidenceId: row.evidenceId,
        sha256: row.sha256,
        mimeType: row.mimeType,
        byteSize: row.byteSize,
        uploader: mediaPerson(row.uploader),
        source: row.source,
        classification: row.classification,
        matchType: row.matchType,
        uploadedAt: row.uploadedAt,
        quarantinedAt: row.quarantinedAt,
        livePosts: row.livePosts,
        holdAuthority: row.holdAuthority,
        holdReference: row.holdReference,
        holdUntil: row.holdUntil,
        bytesHeld: row.bytesHeld,
        blocksAt: row.blocksAt,
      })),
    };
  },
});
