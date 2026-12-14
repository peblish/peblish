import { type } from 'arktype';
import { postListQuery } from './posts.ts';
import { listQuery, nsfwQuery } from './wire.ts';

// The site's feeds (GET /feeds/{feed}): All and Local as anyone sees them, and Subscribed,
// the caller's followed communities. Items are posts.ts Post.

export const FeedName = type("'subscribed' | 'all' | 'local'");

export const FeedParams = type({ '+': 'reject', feed: FeedName });

export const FeedQuery = type({ '+': 'reject', ...listQuery, ...postListQuery, ...nsfwQuery });
