// Owned by lane E2. Browser-safe: the shell's badge imports these, so nothing here touches the database.

/**
 * What a notice is about: a reply or mention, a moderator's removal or restore of the person's
 * content, a ban or unban; `follow_accept`, a remote community accepted the person's request,
 * and `thread_reply`, a new comment in a thread they follow (branch 5; nothing writes either yet);
 * `admin_grant` and `admin_revoke`, another admin made the person a site admin or removed them (admins/).
 */
export const notificationKinds = [
  'reply',
  'mention',
  'mod_remove',
  'mod_restore',
  'ban',
  'unban',
  'follow_accept',
  'thread_reply',
  'admin_grant',
  'admin_revoke',
] as const;
export type NotificationKind = (typeof notificationKinds)[number];

/**
 * A Mark all read's stamp as it hands it out for its Undo (mutations.ts): the rows' read time in
 * whole microseconds, digits only, so it can ride in an address.
 */
export const isReadBatch = (value: string): boolean => /^[1-9][0-9]{0,18}$/.test(value);

/** unreadCount stops counting here; the badge prints "99+" at the cap. */
export const unreadCap = 100;

/** The inbox's filter links (`?filter=`), in the order the page lists them. */
export const inboxFilters = ['all', 'unread', 'replies', 'mentions', 'content', 'account'] as const;
export type InboxFilter = (typeof inboxFilters)[number];

/** The kinds each filter lists. Unread lists every kind and keeps the unread ones. */
export const filterKinds = {
  all: notificationKinds,
  unread: notificationKinds,
  replies: ['reply', 'thread_reply'],
  mentions: ['mention'],
  content: ['mod_remove', 'mod_restore'],
  account: ['ban', 'unban', 'follow_accept', 'admin_grant', 'admin_revoke'],
} as const satisfies Record<InboxFilter, readonly NotificationKind[]>;

/** Why a notice shows a word instead of the text: sensitive content for every viewer, or a comment removed or deleted since. */
export type NoticeWithheld = 'sensitive' | 'removed' | 'deleted';

/**
 * Why a reply or mention names no one, as the thread would not: it is sensitive content the viewer
 * has not declared 16+ for (the post page shows them nothing of it, so this comes first, whatever
 * became of the content), its comment or post is deleted or removed (a tombstone without its
 * author) or gone from the database, or it is in or under a post a moderator removed (whose author
 * and comments the page withholds).
 */
export type NoticeActorWithheld = 'deleted' | 'removed' | 'sensitive';

/** A person or community in a notice (browser-safe copy of the schema's ActorRef fields the row prints). */
export type NoticeActor = { id: string; name: string; displayName: string | null; handle: string; local: boolean };

/** The moderator's statement of reasons behind a removal, restore, ban or unban. */
export type NoticeStatement = {
  modlogId: string;
  /** Null when none was given or the issuing instance is not trusted (`reasonWithheld`). */
  reason: string | null;
  reasonWithheld: boolean;
  /** Only a public entry has a page at /modlog/<id> to link to. */
  public: boolean;
};

export type InboxItem = {
  id: string;
  kind: NotificationKind;
  read: boolean;
  createdAt: string;
  /** Who did it: the replier, the mentioner, the moderator. Null once their row is gone, or when `actorWithheld` is set. */
  actor: NoticeActor | null;
  /** Set when a reply or mention withholds who wrote it (and then `actor` is null): the row says "someone". */
  actorWithheld: NoticeActorWithheld | null;
  community: NoticeActor | null;
  /** Null when `actorWithheld` is set: the row links to its community. */
  postId: string | null;
  /** Null when `actorWithheld` is set: the comment's id stays out of the page. */
  commentId: string | null;
  /** The post's title; null when the post is gone, removed or deleted, the notice is sensitive, or `actorWithheld` is set. */
  postTitle: string | null;
  /** What the notice's text is: the comment (when commentId is set) or the post. Null for a ban. */
  about: 'post' | 'comment' | null;
  /** For a reply: whether it answers a post or a comment of the viewer's. */
  replyTo: 'post' | 'comment' | null;
  withheld: NoticeWithheld | null;
  /** Plain text, a few lines at most; null when withheld, empty or not about content. */
  excerpt: string | null;
  statement: NoticeStatement | null;
};

/** Unread notices per filter group, each counted up to unreadCap. */
export type UnreadByGroup = { replies: number; mentions: number; content: number; account: number };

export type Inbox = { items: InboxItem[]; next: string | null; unread: number; unreadByGroup: UnreadByGroup };
