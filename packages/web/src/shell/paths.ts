import type { ActorRef } from '@peblish/schema/views';

// Where things live, in one place, so a lane that moves a page changes one line. The actor
// pages `/u/<handle>` and `/c/<handle>` are also the actors' ActivityPub ids (README, web rules).

/** A handle in a path: `name` for a local actor, `name@host` for a remote one, with the @ kept readable. */
const handlePath = (handle: string) => encodeURIComponent(handle).replaceAll('%40', '@');

export const postPath = (postId: string) => `/post/${postId}`;
/** The "Continue this thread" permalink: one comment and what is under it. */
export const commentPath = (postId: string, commentId: string) => `/post/${postId}/comments/${commentId}`;
export const communityPath = ({ handle }: Pick<ActorRef, 'handle'>) => `/c/${handlePath(handle)}`;
export const userPath = ({ handle }: Pick<ActorRef, 'handle'>) => `/u/${handlePath(handle)}`;

/** The feeds in the sidebar, by their page (routes/index/-feed/names.ts). Home is `/`, for everyone. */
export const feedPaths = { home: '/', subscribed: '/subscribed', local: '/local', moderating: '/moderating' } as const;

/**
 * A page's Atom feed (routes/-atom): `/feed.atom` below the page's own path, so a handle with a dot or an
 * @host keeps its segment. Home, Local, a community and a person have one.
 */
export const atomPath = (pagePath: string) => `${pagePath === '/' ? '' : pagePath}/feed.atom`;

/** The directory and the resolver (lane DISC). */
export const directoryPaths = { browse: '/communities', find: '/resolve' } as const;

/** The site's own pages (lane ADM). */
export const sitePaths = { rules: '/rules', terms: '/terms', privacy: '/privacy', about: '/about' } as const;

export const createPostPath = '/submit';

/** The community form (lane COMM): a new community (admins) and the edit page of one. */
export const newCommunityPath = '/c/new';
export const editCommunityPath = (handle: string) => `${communityPath({ handle })}/edit`;
// Not /moderators: federation answers /c/<name>/moderators, an imported community's moderators collection (federation/src/http.ts).
export const moderatorsPath = (handle: string) => `${communityPath({ handle })}/mods`;

/** The modlog (lane MODF), the whole of it or one community's, by its handle. */
export const modlogPath = (handle?: string) => (handle ? `/modlog?${new URLSearchParams({ community: handle })}` : '/modlog');

/** One modlog entry, as a notice's statement of reasons links it. */
export const modlogEntryPath = (id: string) => `/modlog?${new URLSearchParams({ entry: id })}`;

/** The report queue (lane REP), the whole of it or one community's, by its handle. */
export const reportQueuePath = (handle?: string) =>
  handle ? `/admin/reports?${new URLSearchParams({ community: handle })}` : '/admin/reports';

/** The inbox (lane E2). */
export const inboxPath = '/notifications';

/** The viewer's saved posts and the public Instances page (branch 5; reserved here so their lanes share no line). */
export const savedPath = '/saved';
export const instancesPath = '/instances';

/** The You page (Commons' You tab): the viewer, their account's pages and the site's pages. */
export const youPath = '/you';

/** The admin tabs (admin-tabs), in their order; each tab's lane owns its route directory. */
export const adminPaths = {
  settings: '/admin/settings',
  pages: '/admin/pages',
  reports: '/admin/reports',
  bans: '/admin/bans',
  peers: '/admin/peers',
  media: '/admin/media',
  registration: '/admin/registration',
  signIn: '/admin/sign-in',
  customCode: '/admin/custom-code',
  admins: '/admin/admins',
} as const;
