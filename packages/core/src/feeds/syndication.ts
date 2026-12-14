import type { ActorRef } from '@peblish/schema/views';
import { inArray } from 'drizzle-orm';
import { gateOf, hideNsfw } from '../communities/gate.ts';
import { findCommunityId, readCommunityRef } from '../communities/read.ts';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { postPages, type PostPage, type PostRow } from '../posts/read.ts';
import { findPerson } from '../profiles/read.ts';
import { readFeedRows, type FeedScope } from './read.ts';

// What a feed's Atom document lists (web: routes/-atom): the newest posts of Home, Local, a
// community or a person, as a signed-out visitor sees them, whoever asks. Every decision is an
// existing rule's, with no viewer: the subject as its page decides it (findCommunityId and
// readCommunityRef under the signed-out gate, findPerson as readProfile finds them), the rows as
// the feed decides them (readFeedRows, Hide NSFW on, so a flagged post is left out rather than
// covered), and each post's words as its own page decides them (postPages). It all runs in one
// read-only snapshot. readSyndicationHead is its cheap first half, for a validator: the subject and
// a stamp of what the entries show, without reading or rendering their words.

/** How many entries a feed's document holds: a fixed number, newest first, with no sort and no paging. */
export const syndicationSize = 30;

export type SyndicationSubject =
  { kind: 'home' } | { kind: 'local' } | { kind: 'community'; handle: string } | { kind: 'person'; handle: string };

/** A feed without its entries' words: enough to tell whether its document changed. */
export type SyndicationHead = {
  /** The community or the person the feed is about; null for Home and Local. */
  actor: ActorRef | null;
  /**
   * Text that changes whenever the document would: the subject's names, each row's id, times and the
   * fields an entry shows, and the names of each row's author and community (which a rename changes
   * without touching a post).
   */
  stamp: string;
};

export type Syndication = SyndicationHead & {
  /** Shown posts only, each with its body (null when it has none), newest first. */
  posts: PostPage[];
};

/** The feed's own scope: null when its page would not be shown to a signed-out visitor. */
async function subjectOf(subject: SyndicationSubject, q: Queryable): Promise<{ actor: ActorRef | null; scope?: FeedScope } | null> {
  switch (subject.kind) {
    case 'home':
    case 'local':
      return { actor: null };
    case 'community': {
      // As the community page decides: unknown, deleted or removed is missing, and a flagged one is a gate.
      const id = await findCommunityId(subject.handle, q);
      const community = id && (await readCommunityRef(id, q));
      if (!community || gateOf(community.flagged, null, false) !== 'none') return null;
      return { actor: community.actor, scope: { communityId: community.actor.id } };
    }
    case 'person': {
      // As the profile page decides: unknown is missing and a deleted account lists nothing. A site ban
      // changes neither, so a banned person's feed lists what their Posts tab lists.
      const person = await findPerson(subject.handle, q);
      if (!person || person.deleted) return null;
      return { actor: person.actor, scope: { authorId: person.actor.id } };
    }
  }
}

/** The rows a feed lists and its head, or null when it has none to give (its page would answer 404 or a gate). */
async function headOf(subject: SyndicationSubject, q: Queryable): Promise<(SyndicationHead & { rows: PostRow[] }) | null> {
  const found = await subjectOf(subject, q);
  if (!found) return null;
  const { items: rows } = await readFeedRows(
    { feed: subject.kind === 'local' ? 'local' : 'all', sort: 'new', limit: syndicationSize, scope: found.scope, nsfw: hideNsfw },
    null,
    q,
  );
  const ids = [...new Set(rows.flatMap((row) => [row.authorId, row.communityId]))];
  const named =
    ids.length === 0
      ? []
      : await q
          .select({ id: actors.id, name: actors.name, displayName: actors.displayName })
          .from(actors)
          .where(inArray(actors.id, ids))
          .orderBy(actors.id);
  const stamp = JSON.stringify([
    found.actor && [found.actor.id, found.actor.handle, found.actor.displayName],
    rows.map((row) => [
      row.id,
      row.publishedAt,
      row.editedAt,
      row.title,
      row.url,
      row.urlContentType,
      row.thumbnailUrl,
      row.bodyMd,
      row.contentHtml,
    ]),
    named.map(({ id, name, displayName }) => [id, name, displayName]),
  ]);
  return { actor: found.actor, stamp, rows };
}

const snapshot = <T>(read: (q: Queryable) => Promise<T>): Promise<T> =>
  db().transaction(read, { isolationLevel: 'repeatable read', accessMode: 'read only' });

/** A feed's head alone, or null as readSyndication answers it: no post's page is read. */
export const readSyndicationHead = (subject: SyndicationSubject): Promise<SyndicationHead | null> =>
  snapshot(async (q) => {
    const head = await headOf(subject, q);
    return head && { actor: head.actor, stamp: head.stamp };
  });

/** A feed's entries, or null when it has none to give (its page would answer 404 or a gate). */
export function readSyndication(subject: SyndicationSubject): Promise<Syndication | null> {
  return snapshot(async (q) => {
    const head = await headOf(subject, q);
    if (!head) return null;
    const pages = head.rows.length === 0 ? [] : await postPages(head.rows, null, q, hideNsfw);
    // A post its page would withhold (it carries no address then) is no entry.
    return { actor: head.actor, stamp: head.stamp, posts: pages.filter(({ view }) => view.permalink !== undefined) };
  });
}
