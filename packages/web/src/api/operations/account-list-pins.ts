import { pinnedCommunities } from '@peblish/core/pins/list';
import { PinnedCommunity } from '@peblish/schema/api/account';
import { ListQuery, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { decodeCursor, pageLimit, pageOf } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { refMaker } from './_account.ts';

/** The place after which a page starts. */
const Place = type({ after: '0 <= number.integer <= 100000' });

export const operation = defineOperation({
  method: 'GET',
  path: '/account/pins',
  scope: 'account:read',
  summary:
    "The account's pinned communities in its sidebar's order, each at its place counting from 0; a pin the sidebar does not show (no longer followed, closed, gated or blocked) is left out.",
  query: ListQuery,
  response: Page(PinnedCommunity),
  handle: async ({ caller, query }) => {
    const limit = pageLimit(query);
    const after = decodeCursor(Place, query.cursor)?.after ?? -1;
    const [pins, refs] = await Promise.all([pinnedCommunities(caller.principal.actorId), refMaker()]);
    const page = pageOf(pins.filter((pin) => pin.position > after).slice(0, limit + 1), limit, (pin) => ({ after: pin.position }));
    return {
      items: page.items.map((pin) => ({ community: refs.community(pin.community), position: pin.position })),
      nextCursor: page.nextCursor,
    };
  },
});
