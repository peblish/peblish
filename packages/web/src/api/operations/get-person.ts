import { Person } from '@peblish/schema/api/people';
import { Id, NsfwQuery } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { personOf, profileById } from './_read-people.ts';
import { nsfwOf, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/people/{id}',
  scope: 'read',
  summary:
    "A person as their profile shows them. Flagged communities they moderate, and comments under flagged posts in the comment count, only with nsfw=true and the account's 16+ declaration; the post count is the profile's.",
  params: type({ '+': 'reject', id: Id }),
  query: NsfwQuery,
  response: Person,
  handle: async ({ params, query, caller }) => {
    const viewer = viewerOf(caller);
    const nsfw = nsfwOf(query);
    return personOf(await profileById(params.id, viewer, nsfw), viewer, nsfw);
  },
});
