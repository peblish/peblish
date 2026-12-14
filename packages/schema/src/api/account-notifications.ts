import { type } from 'arktype';
import { CommunityRef, PersonRef } from './refs.ts';
import { Id, listQuery, Timestamp } from './wire.ts';

// The account's inbox (/account/notifications): each notice as the inbox page shows it and
// nothing more. A key is left out where the page shows nothing (posts.ts states the rule).

export const NotificationKind = type(
  "'reply' | 'mention' | 'mod_remove' | 'mod_restore' | 'ban' | 'unban' | 'follow_accept' | 'thread_reply' | 'admin_grant' | 'admin_revoke'",
);

/** The inbox's filters: all, unread, replies (and followed threads), mentions, content (removals and restores), account (bans, accepted follows and the admin role). */
export const NotificationFilter = type("'all' | 'unread' | 'replies' | 'mentions' | 'content' | 'account'");

export const NotificationQuery = type({ '+': 'reject', ...listQuery, 'filter?': NotificationFilter });

export const Notification = type({
  id: Id,
  kind: NotificationKind,
  read: 'boolean',
  createdAt: Timestamp,
  /** Who did it: the replier, the mentioner, the moderator. Left out once they are gone, or when actorWithheld is set. */
  'actor?': PersonRef,
  /** Why a reply or mention names no one, as its thread would not: its content was deleted or removed, or is sensitive and the account has not declared 16+. */
  'actorWithheld?': "'deleted' | 'removed' | 'sensitive'",
  'community?': CommunityRef,
  'postId?': Id,
  'commentId?': Id,
  'postTitle?': 'string',
  /** What the notice's text is about. */
  'about?': "'post' | 'comment'",
  /** For a reply: whether it answers the account's post or its comment. */
  'replyTo?': "'post' | 'comment'",
  /** Why the text is not shown. */
  'withheld?': "'sensitive' | 'removed' | 'deleted'",
  /** Plain text, a few lines at most. */
  'excerpt?': 'string',
  /** The moderator's statement behind a removal, restore, ban or unban. `public` entries are in GET /modlog. */
  'statement?': type({ modlogId: Id, 'reason?': 'string', reasonWithheld: 'boolean', public: 'boolean' }),
});

const unread = 'number.integer >= 0';

/** A page of notices, with the unread counts the inbox shows (each counted up to 100). */
export const Notifications = type({
  items: Notification.array(),
  nextCursor: 'string | null',
  unread,
  unreadByGroup: { replies: unread, mentions: unread, content: unread, account: unread },
});

/** Mark all read's answer: how many it marked, and the batch that undoes it (left out when it marked none). */
export const ReadAll = type({ count: unread, 'batch?': 'string' });

/** The batch a Mark all read answered. */
export const UndoReadAll = type({
  '+': 'reject',
  batch: type(/^[1-9][0-9]{0,18}$/).describe('a batch from POST /account/notifications/read-all'),
});

export const Restored = type({ count: unread });
