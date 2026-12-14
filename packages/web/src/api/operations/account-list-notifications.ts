import { localHandles } from '@peblish/core/identity/handles';
import { readInbox } from '@peblish/core/notifications/read';
import type { InboxItem, NoticeActor } from '@peblish/core/notifications/view';
import { Notifications, NotificationQuery } from '@peblish/schema/api/account-notifications';
import { Id } from '@peblish/schema/api/wire';
import { decodeCursor, encodeCursor, pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { present, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/account/notifications',
  scope: 'account:read',
  summary:
    "The account's notifications, newest first, as its inbox shows them, under one of the inbox's filters; with the unread count and the unread count of each filter group (each up to 100).",
  query: NotificationQuery,
  response: Notifications,
  handle: async ({ caller, query }) => {
    const cursor = decodeCursor(Id, query.cursor);
    const [inbox, { host }] = await Promise.all([
      readInbox(viewerOf(caller), { filter: query.filter ?? 'all', cursor, limit: pageLimit(query) }),
      localHandles(),
    ]);
    // The inbox's people and communities as refs, whose handles always carry the host.
    const handleOf = (actor: NoticeActor) => (actor.local ? `${actor.handle}@${host}` : actor.handle);
    const person = (actor: NoticeActor) =>
      present({ id: actor.id, handle: handleOf(actor), displayName: actor.displayName ?? undefined, local: actor.local });
    const community = (actor: NoticeActor) => ({
      id: actor.id,
      handle: handleOf(actor),
      title: actor.displayName ?? actor.name,
      local: actor.local,
    });
    const notice = (item: InboxItem) =>
      present({
        id: item.id,
        kind: item.kind,
        read: item.read,
        createdAt: item.createdAt,
        actor: item.actor ? person(item.actor) : undefined,
        actorWithheld: item.actorWithheld ?? undefined,
        community: item.community ? community(item.community) : undefined,
        postId: item.postId ?? undefined,
        commentId: item.commentId ?? undefined,
        postTitle: item.postTitle ?? undefined,
        about: item.about ?? undefined,
        replyTo: item.replyTo ?? undefined,
        withheld: item.withheld ?? undefined,
        excerpt: item.excerpt ?? undefined,
        statement: item.statement ? present(item.statement) : undefined,
      });
    return {
      items: inbox.items.map(notice),
      nextCursor: inbox.next === null ? null : encodeCursor(inbox.next),
      unread: inbox.unread,
      unreadByGroup: inbox.unreadByGroup,
    };
  },
});
