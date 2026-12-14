import { movePinAs } from '@peblish/core/pins/pins';
import { PinMove, PinOrder, TargetParams } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/account/pins/{id}/move',
  scope: 'account:write',
  summary:
    'Moves a pinned community one place up or down from the order as it stands, as the sidebar does; answers its new place and the whole order (community ids). A move past either end changes nothing.',
  params: TargetParams,
  body: PinMove,
  response: PinOrder,
  handle: async ({ caller, params, body }) => {
    const { position, order } = unwrap(await movePinAs(caller.principal, { communityId: params.id, direction: body.direction }));
    return { position, order };
  },
});
