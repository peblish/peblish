import { beforeEach, describe, expect, test } from 'vitest';
import { siteBans } from '../bans/tables.ts';
import { actors } from '../db/tables/actors.ts';
import { writer } from '../db/write.ts';
import { peerControls } from '../peers/tables.ts';
import { eq } from 'drizzle-orm';
import { truncateAll } from '../testing/db.ts';
import { seedComment } from '../testing/seed-az.ts';
import { seedFeedPost, seedFeedWorld } from '../testing/seed-c1.ts';
import { posts } from '../db/tables/content.ts';
import { readSyndication, readSyndicationHead, syndicationSize, type SyndicationSubject } from './syndication.ts';

// What a feed's Atom document lists, against a real database: what a signed-out visitor sees of
// Home, Local, a community and a person, whoever asks (the read takes no viewer), flagged posts
// left out rather than covered, and no feed at all where the page would answer 404 or a gate; and
// its head's stamp, which follows every change the document shows.

beforeEach(truncateAll);

const titles = async (subject: SyndicationSubject) => (await readSyndication(subject))?.posts.map(({ view }) => view.title);

describe('what a feed lists', () => {
  test('Home: the newest live posts of open communities, without flagged, removed or deleted ones, each with its body', async () => {
    const { instances, people, communities } = await seedFeedWorld();
    const post = (community: { id: string }, title: string, ago: number, extra = {}) =>
      seedFeedPost(instances.local, community, people.author, { title, ago, ...extra });
    await post(communities.news, 'older', 2_000, { bodyMd: 'The *body*.' });
    await post(communities.remoteTech, 'newer', 1_000);
    await post(communities.news, 'flagged', 500, { sensitive: true });
    await post(communities.adult, 'in a sensitive community', 500);
    await post(communities.news, 'removed', 500, { removedAt: new Date() });
    await post(communities.news, 'deleted', 500, { deletedAt: new Date() });
    await post(communities.gone, 'in a removed community', 500);
    await post(communities.deleted, 'in a deleted community', 500);

    const home = await readSyndication({ kind: 'home' });
    expect(home?.actor).toBeNull();
    expect(home?.posts.map(({ view }) => view.title)).toEqual(['newer', 'older']);
    expect(home?.posts[1]?.body).toEqual({ kind: 'markdown', source: 'The *body*.' });
    expect(home?.posts.every(({ view }) => view.permalink !== undefined)).toBe(true);
  });

  test(`a fixed ${syndicationSize} entries, newest first`, async () => {
    const { instances, people, communities } = await seedFeedWorld();
    for (let i = 0; i < syndicationSize + 5; i += 1)
      await seedFeedPost(instances.local, communities.news, people.author, { title: `post ${i}`, ago: (i + 1) * 1_000 });
    const listed = await titles({ kind: 'home' });
    expect(listed).toHaveLength(syndicationSize);
    expect(listed?.[0]).toBe('post 0');
    expect(listed?.at(-1)).toBe(`post ${syndicationSize - 1}`);
  });

  test('Local: the posts of local communities only', async () => {
    const { instances, people, communities } = await seedFeedWorld();
    await seedFeedPost(instances.local, communities.news, people.author, { title: 'here' });
    await seedFeedPost(instances.local, communities.remoteTech, people.author, { title: 'there' });
    expect(await titles({ kind: 'local' })).toEqual(['here']);
  });

  test('a community: its own posts, by its local or full handle; none for an unknown, removed, deleted or flagged one', async () => {
    const { instances, people, communities } = await seedFeedWorld();
    await seedFeedPost(instances.local, communities.news, people.author, { title: 'in news' });
    await seedFeedPost(instances.local, communities.art, people.author, { title: 'in art' });
    await seedFeedPost(instances.local, communities.news, people.author, { title: 'flagged in news', sensitive: true });
    await seedFeedPost(instances.local, communities.remoteTech, people.author, { title: 'in technology' });

    const news = await readSyndication({ kind: 'community', handle: 'news' });
    expect(news?.actor?.handle).toBe('news');
    expect(news?.posts.map(({ view }) => view.title)).toEqual(['in news']);
    expect(await titles({ kind: 'community', handle: 'technology@lemmy.test' })).toEqual(['in technology']);
    for (const handle of ['nobody', 'gone@lemmy.test', 'deleted@lemmy.test', 'adult'])
      expect(await readSyndication({ kind: 'community', handle }), handle).toBeNull();
  });

  test('a person: their posts, not their comments, as their Posts tab lists them; none for an unknown or deleted person', async () => {
    const { instances, people, communities } = await seedFeedWorld();
    const mine = await seedFeedPost(instances.local, communities.news, people.author, { title: 'by author' });
    await seedFeedPost(instances.local, communities.news, people.remoteAuthor, { title: 'by someone else' });
    await seedFeedPost(instances.local, communities.news, people.author, { title: 'flagged by author', sensitive: true });
    await seedFeedPost(instances.local, communities.adult, people.author, { title: 'in a sensitive community' });
    await seedFeedPost(instances.local, communities.news, people.author, { title: 'not yet published', ago: -60_000 });
    await seedFeedPost(instances.local, communities.remoteTech, people.author, { title: 'in a blocked peer’s community' });
    await writer().insert(peerControls).values({ instanceId: instances.lemmy.id, blocked: true });
    await seedComment(instances.local, mine, people.author);

    const author = await readSyndication({ kind: 'person', handle: 'author' });
    expect(author?.actor?.handle).toBe('author');
    expect(author?.posts.map(({ view }) => view.title)).toEqual(['by author']);
    expect(await titles({ kind: 'person', handle: '@Author' })).toEqual(['by author']);
    expect(await readSyndication({ kind: 'person', handle: 'nobody' })).toBeNull();

    // A site ban leaves the profile page as it was, and so the feed.
    await writer().insert(siteBans).values({ actorId: people.author.id, source: 'local' });
    expect(await titles({ kind: 'person', handle: 'author' })).toEqual(['by author']);

    await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, people.author.id));
    expect(await readSyndication({ kind: 'person', handle: 'author' })).toBeNull();
  });
});

describe("a feed's stamp", () => {
  test("is the full read's, and changes with an edit, a removal, a new post and an author's new name", async () => {
    const { instances, people, communities } = await seedFeedWorld();
    const post = await seedFeedPost(instances.local, communities.news, people.author, { title: 'first', ago: 2_000 });
    const subject = { kind: 'community', handle: 'news' } as const;
    const stamp = async () => {
      const [head, full] = await Promise.all([readSyndicationHead(subject), readSyndication(subject)]);
      expect(head?.stamp).toBe(full?.stamp);
      return head?.stamp;
    };
    const seen = [await stamp()];
    const changed = async (what: string) => {
      const now = await stamp();
      expect(seen, what).not.toContain(now);
      seen.push(now);
    };
    expect(await stamp(), 'the same rows').toBe(seen[0]);
    // A remote Update may keep its time while its words change.
    await writer().update(posts).set({ bodyMd: 'new words' }).where(eq(posts.id, post.id));
    await changed('an edit');
    await writer().update(actors).set({ displayName: 'Renamed' }).where(eq(actors.id, people.author.id));
    await changed("the author's new name");
    await seedFeedPost(instances.local, communities.news, people.author, { title: 'second', ago: 1_000 });
    await changed('a new post');
    await writer().update(posts).set({ removedAt: new Date() }).where(eq(posts.id, post.id));
    await changed('a removal');
  });
});
