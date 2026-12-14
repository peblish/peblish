import { mediaOverview } from '@peblish/core/mediascan/overview';
import { MediaOverview } from '@peblish/schema/api/admin-media';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { mediaPerson } from './_admin-media.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/media',
  scope: 'admin:read',
  summary: "The image scanner's state and counts, the latest failed scans and the evidence of decided or held incidents.",
  response: MediaOverview,
  handle: async ({ caller }) => {
    const overview = unwrap(await mediaOverview(caller.principal));
    return {
      scanner: overview.scanner,
      uploadsEnabled: overview.uploadsEnabled,
      remoteMediaEnabled: overview.remoteMediaEnabled,
      undecidedPurgeDays: overview.undecidedPurgeDays,
      counts: overview.counts,
      failed: overview.failed.map((row) => ({ mediaId: row.mediaId, uploader: mediaPerson(row.uploader), at: row.at, reason: row.reason })),
      evidence: overview.evidence.map((row) => ({
        id: row.evidenceId,
        mediaId: row.mediaId,
        manifestSha256: row.manifestSha256,
        status: row.status,
        decidedAt: row.decidedAt,
        decidedBy: mediaPerson(row.decidedBy),
        bytes: row.bytes,
        holdAuthority: row.holdAuthority,
        holdReference: row.holdReference,
        holdUntil: row.holdUntil,
        retainUntil: row.retainUntil,
        manifest: row.manifest,
      })),
    };
  },
});
