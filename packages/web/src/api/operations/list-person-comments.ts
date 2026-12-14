import { readActivity } from '@peblish/core/profiles/read';
import { PersonComment } from '@peblish/schema/api/comments';
import { ActivityQuery } from '@peblish/schema/api/people';
import { Id, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { activityShown, profileById } from './_read-people.ts';
import { coreCursor, nextCursor, nsfwOf, readSite, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/people/{id}/comments',
  scope: 'read',
  summary:
    "A person's comments as their profile lists them, each with its post and community. Comments under a flagged post only with nsfw=true and the account's 16+ declaration.",
  params: type({ '+': 'reject', id: Id }),
  query: ActivityQuery,
  response: Page(PersonComment),
  handle: async ({ params, query, caller }) => {
    const viewer = viewerOf(caller);
    const nsfw = nsfwOf(query);
    const profile = await profileById(params.id, viewer, nsfw);
    if (!activityShown(profile)) return { items: [], nextCursor: null };
    const page = await readActivity(
      {
        personId: profile.actor.id,
        tab: 'comments',
        sort: query.sort ?? 'new',
        cursor: coreCursor(query.cursor),
        limit: pageLimit(query),
        nsfw,
      },
      viewer,
    );
    const site = await readSite();
    const items = page.items.flatMap((item) =>
      item.kind === 'comment'
        ? [
            {
              ...site.comment(item.comment, false),
              post: { id: item.comment.post.id, title: item.comment.post.title },
              community: site.community(item.comment.community),
            },
          ]
        : [],
    );
    return { items, nextCursor: nextCursor(page.next) };
  },
});
