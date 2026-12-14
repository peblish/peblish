import { Community, HandleQuery } from '@peblish/schema/api/communities';
import { defineOperation } from '../operation.ts';
import { communityIdOf, readCommunity } from './_read-communities.ts';
import { nsfwOf, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/communities/lookup',
  scope: 'read',
  summary:
    "A community this server holds, by handle (name@host; a local one also by its bare name). A flagged community only with nsfw=true and the account's 16+ declaration.",
  query: HandleQuery,
  response: Community,
  handle: async ({ query, caller }) => readCommunity(await communityIdOf(query.handle), viewerOf(caller), nsfwOf(query)),
});
