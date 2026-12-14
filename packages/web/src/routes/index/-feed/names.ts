import type { FeedName } from '@peblish/core/feeds/input';
import type { MessageKey } from '../../../i18n/translate.ts';

/** The four feed pages: Home (`/`, for everyone), Subscribed and Moderating (signed in), and Local. */
export const feedRoutes = ['home', 'subscribed', 'local', 'moderating'] as const;
export type FeedRoute = (typeof feedRoutes)[number];

/** Each feed page's name, in the shell's catalogue (the feed's view header, its rail and the sidebar). */
export const feedTitleKeys = {
  home: 'feed.home',
  subscribed: 'feed.subscribed',
  local: 'feed.local',
  moderating: 'feed.moderating',
} as const satisfies Record<FeedRoute, MessageKey<'shell'>>;

/** The core feed a page shows: Home is All, the same for everyone; the others are their namesakes. */
export const routeFeed = (route: FeedRoute): FeedName => (route === 'home' ? 'all' : route);
