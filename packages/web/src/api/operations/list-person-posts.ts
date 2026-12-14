import { readActivity } from '@peblish/core/profiles/read';
import { ActivityQuery } from '@peblish/schema/api/people';
import { Post } from '@peblish/schema/api/posts';
import { Id, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { activityShown, profileById } from './_read-people.ts';
import { coreCursor, nextCursor, nsfwOf, readSite, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/people/{id}/posts',
  scope: 'read',
  summary:
    "A person's posts as their profile lists them; none for a deleted account or someone the account blocks. Flagged posts only with nsfw=true and the account's 16+ declaration.",
  params: type({ '+': 'reject', id: Id }),
  query: ActivityQuery,
  response: Page(Post),
  handle: async ({ params, query, caller }) => {
    const viewer = viewerOf(caller);
    const nsfw = nsfwOf(query);
    const profile = await profileById(params.id, viewer, nsfw);
    if (!activityShown(profile)) return { items: [], nextCursor: null };
    const page = await readActivity(
      {
        personId: profile.actor.id,
        tab: 'posts',
        sort: query.sort ?? 'new',
        cursor: coreCursor(query.cursor),
        limit: pageLimit(query),
        postsNsfw: nsfw,
      },
      viewer,
    );
    const site = await readSite();
    return { items: page.items.flatMap((item) => (item.kind === 'post' ? [site.post(item.post)] : [])), nextCursor: nextCursor(page.next) };
  },
});
