import { readPeer } from '@peblish/core/peers/read';
import { updatePeerAs } from '@peblish/core/peers/service';
import { Peer, PeerActionBody, PeerActionParams } from '@peblish/schema/api/admin-peers';
import { changes, hostFrom } from '../../routes/admin/peers/-act.ts';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { peer } from './_admin-peers.ts';
import { storableAt } from './_write-input.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/peers/{domain}/{action}',
  scope: 'admin:peers',
  summary: "Approve or quarantine a peer's media, pause or resume its inbox, or block or unblock it, with an optional reason.",
  params: PeerActionParams,
  body: PeerActionBody,
  response: Peer,
  handle: async ({ caller, params, body }) => {
    const reason = storableAt('body.reason', body.reason?.trim());
    const { instanceId } = unwrap(
      await updatePeerAs(caller.principal, hostFrom(params.domain), { ...changes[params.action], ...(reason ? { reason } : {}) }),
    );
    const { peer: row, trusted } = unwrap(await readPeer(caller.principal, instanceId));
    if (!row) return refuse('target.not_found');
    return peer(row, trusted);
  },
});
