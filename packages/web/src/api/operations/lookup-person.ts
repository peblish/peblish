import { HandleQuery } from '@peblish/schema/api/communities';
import { Person } from '@peblish/schema/api/people';
import { defineOperation } from '../operation.ts';
import { personOf, profileOf } from './_read-people.ts';
import { nsfwOf, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/people/lookup',
  scope: 'read',
  summary:
    'A person this server holds, by handle (name@host; a local one also by its bare name). Answered as GET /people/{id} answers it for the same nsfw.',
  query: HandleQuery,
  response: Person,
  handle: async ({ query, caller }) => {
    const viewer = viewerOf(caller);
    const nsfw = nsfwOf(query);
    return personOf(await profileOf(query.handle, viewer, nsfw), viewer, nsfw);
  },
});
