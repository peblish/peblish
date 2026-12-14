import { defaultPeriod, defaultSort } from '@peblish/core/feeds/input';
import { readFeed } from '@peblish/core/feeds/read';
import { FeedQuery } from '@peblish/schema/api/feeds';
import { Post } from '@peblish/schema/api/posts';
import { Id, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { openCommunity } from './_read-communities.ts';
import { coreCursor, nextCursor, nsfwOf, readSite, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/communities/{id}/posts',
  scope: 'read',
  summary:
    "A community's posts as its page lists them, in the feeds' sorts. A flagged community, or post, only with nsfw=true and the account's 16+ declaration. The first page starts with up to 5 posts its moderators pinned, beyond the limit; later pages leave them out.",
  params: type({ '+': 'reject', id: Id }),
  query: FeedQuery,
  response: Page(Post),
  handle: async ({ params, query, caller }) => {
    const viewer = viewerOf(caller);
    const nsfw = nsfwOf(query);
    await openCommunity(params.id, viewer, nsfw);
    const page = await readFeed(
      {
        feed: 'all',
        sort: query.sort ?? defaultSort,
        period: query.period ?? defaultPeriod,
        cursor: coreCursor(query.cursor),
        limit: pageLimit(query),
        pinned: true,
        scope: { communityId: params.id },
        nsfw,
      },
      viewer,
    );
    const site = await readSite();
    return { items: page.items.map(site.post), nextCursor: nextCursor(page.next) };
  },
});
