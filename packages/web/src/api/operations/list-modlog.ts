import { describeTargets, type ActorLabel, type ModlogLine, type ModlogTarget } from '@peblish/core/modlog/describe';
import type { ModlogViewer } from '@peblish/core/modlog/filters';
import { actionGroups } from '@peblish/core/modlog/groups';
import { readModlogPage } from '@peblish/core/modlog/page';
import { ModlogEntry, ModlogQuery } from '@peblish/schema/api/modlog';
import { Page } from '@peblish/schema/api/wire';
import { pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { coreCursor, nextCursor, nsfwOf, present, readSite, viewerOf } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/modlog',
  scope: 'read',
  summary:
    "The public modlog, newest first, with the private rows about the account: by community, action group or other instances. A flagged post's title or comment's excerpt only with nsfw=true and the account's 16+ declaration.",
  query: ModlogQuery,
  response: Page(ModlogEntry),
  handle: async ({ query, caller }) => {
    // A member's view whatever the account moderates: the moderator and admin views are the mod:read and admin:read operations'.
    const viewer: ModlogViewer = { admin: false, moderates: [], actorId: viewerOf(caller).actorId };
    const cursor = coreCursor(query.cursor);
    const page = await readModlogPage(
      {
        limit: pageLimit(query),
        ...(query.entry && { id: query.entry }),
        ...(query.community && { communityId: query.community }),
        ...(query.action && { actions: [...actionGroups[query.action]] }),
        ...(query.remote && { remote: true }),
        ...(cursor && { cursor }),
      },
      { viewer },
    );
    const [lines, { host }] = await Promise.all([describeTargets(page.entries, { viewer, nsfw: nsfwOf(query) }), readSite()]);
    const actor = (label: ActorLabel) =>
      present({
        id: label.id ?? undefined,
        handle: label.local && !label.handle.includes('@') ? `${label.handle}@${host}` : label.handle,
        local: label.local,
      });
    const target = (found: ModlogTarget) => {
      switch (found.kind) {
        case 'post':
          return present({
            kind: found.kind,
            id: found.postId ?? undefined,
            apId: found.apId,
            text: found.label ?? undefined,
            author: found.author ? actor(found.author) : undefined,
          });
        case 'comment':
          return present({
            kind: found.kind,
            id: found.commentId ?? undefined,
            postId: found.postId ?? undefined,
            apId: found.apId,
            text: found.label ?? undefined,
            author: found.author ? actor(found.author) : undefined,
          });
        case 'person':
          return present({ kind: found.kind, id: found.person.id ?? undefined, actor: actor(found.person) });
        case 'community':
          return present({ kind: found.kind, id: found.community.id ?? undefined, actor: actor(found.community) });
        case 'instance':
          return { kind: found.kind, host: found.host };
      }
    };
    // The few details the page prints (modlog/-load.ts lineView); settings changes and the rest stay here.
    const entry = ({ entry: row, relayed, moderator, community, target: found }: ModlogLine) =>
      present({
        id: row.id,
        action: row.action,
        createdAt: row.createdAt,
        public: row.public,
        reason: row.reason ?? undefined,
        reasonWithheld: row.reasonWithheld,
        relayed,
        moderator: moderator ? actor(moderator) : undefined,
        community: community ? actor(community) : undefined,
        target: found ? target(found) : undefined,
        // Read back from the row's JSON, so written as every other timestamp here.
        expiresAt: row.details.expiresAt ? new Date(row.details.expiresAt).toISOString() : undefined,
        removeContent: row.details.removeContent,
        removedPosts: row.details.removedPosts,
        removedComments: row.details.removedComments,
      });
    return { items: lines.map(entry), nextCursor: nextCursor(page.next) };
  },
});
