import { decodeCursor as decodeModlogCursor, encodeCursor as encodeModlogCursor } from '@peblish/core/modlog/filters';
import { actionGroups } from '@peblish/core/modlog/groups';
import { readModeratorModlog } from '@peblish/core/modlog/moderator';
import { ModModlogPage, ModModlogQuery } from '@peblish/schema/api/mod-log';
import { encodeCursor, pageLimit } from '../list.ts';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { positionOf, refMaker } from './_mod.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/mod/modlog',
  scope: 'mod:read',
  summary: 'The modlog of the communities the caller moderates, newest first, entries kept from the public log included.',
  query: ModModlogQuery,
  response: ModModlogPage,
  handle: async ({ caller, query }) => {
    const after = positionOf(query.cursor);
    const page = unwrap(
      await readModeratorModlog(caller.principal, {
        limit: pageLimit(query),
        ...(query.communityId && { communityId: query.communityId }),
        ...(query.group && { actions: [...actionGroups[query.group]] }),
        ...(after && { cursor: encodeModlogCursor(after.at, after.id) }),
      }),
    );
    const refs = await refMaker();
    const next = page.next ? decodeModlogCursor(page.next) : null;
    return {
      items: page.lines.map(({ entry, relayed, moderator, community, target }) => {
        const { details } = entry;
        return {
          id: entry.id,
          action: entry.action,
          createdAt: entry.createdAt,
          public: entry.public,
          reason: entry.reason,
          relayed,
          moderator: refs.named(moderator),
          community: refs.named(community),
          target: targetOf(target, refs),
          // A peer's ban may store its end in another ISO form; the API writes every time one way.
          ...(details.expiresAt !== undefined && { expiresAt: details.expiresAt && new Date(details.expiresAt).toISOString() }),
          ...(details.removeContent !== undefined && { removeContent: details.removeContent }),
          ...(details.removedPosts !== undefined && { removedPosts: details.removedPosts }),
          ...(details.removedComments !== undefined && { removedComments: details.removedComments }),
        };
      }),
      nextCursor: next ? encodeCursor({ at: next.createdAt, id: next.id }) : null,
    };
  },
});

type Line = Awaited<ReturnType<typeof readModeratorModlog>> & { ok: true };

function targetOf(target: Line['lines'][number]['target'], refs: Awaited<ReturnType<typeof refMaker>>) {
  if (!target) return null;
  switch (target.kind) {
    case 'post':
      return { kind: target.kind, postId: target.postId, label: target.label, author: refs.named(target.author) };
    case 'comment':
      return {
        kind: target.kind,
        commentId: target.commentId,
        postId: target.postId,
        label: target.label,
        author: refs.named(target.author),
      };
    case 'person': {
      const person = refs.named(target.person);
      return person && { kind: target.kind, person };
    }
    case 'community': {
      const community = refs.named(target.community);
      return community && { kind: target.kind, community };
    }
    case 'instance':
      return { kind: target.kind, host: target.host };
  }
}
