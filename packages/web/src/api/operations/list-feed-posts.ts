import { defaultPeriod, defaultSort } from '@peblish/core/feeds/input';
import { readFeedSnapshot } from '@peblish/core/feeds/read';
import { FeedParams, FeedQuery } from '@peblish/schema/api/feeds';
import { Post } from '@peblish/schema/api/posts';
import { Page } from '@peblish/schema/api/wire';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { coreCursor, nextCursor, nsfwOf, readSite, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/feeds/{feed}',
  scope: 'read',
  summary:
    "A feed's posts as the website lists them to the account: subscribed (its followed communities), all or local. Flagged posts only with nsfw=true and the account's 16+ declaration. The first page of all and local starts with up to 5 posts a site admin pinned, beyond the limit; later pages leave them out.",
  params: FeedParams,
  query: FeedQuery,
  response: Page(Post),
  handle: async ({ params, query, caller }) => {
    const page = await readFeedSnapshot(
      {
        feed: params.feed,
        sort: query.sort ?? defaultSort,
        period: query.period ?? defaultPeriod,
        cursor: coreCursor(query.cursor),
        limit: pageLimit(query),
        pinned: true,
        nsfw: nsfwOf(query),
      },
      viewerOf(caller),
    );
    const site = await readSite();
    return { items: page.items.map(site.post), nextCursor: nextCursor(page.next) };
  },
});
