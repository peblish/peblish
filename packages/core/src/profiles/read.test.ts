import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, test } from 'vitest';
import { hideNsfw, showNsfw, type NsfwChoice } from '../communities/gate.ts';
import { actors } from '../db/tables/actors.ts';
import { writer } from '../db/write.ts';
import { seedBlock } from '../testing/seed-e1.ts';
import { truncateAll } from '../testing/db.ts';
import { seedBan, seedComment, seedCommunityRemoval, seedModerator, seedPost } from '../testing/seed-az.ts';
import { declareAge } from '../testing/seed-b1.ts';
import { seedFeedPost } from '../testing/seed-c1.ts';
import { seedPerson } from '../testing/seed-f.ts';
import { seedActor, seedInstance } from '../testing/seed.ts';
import { liftableBans, readActivity, readProfile, type ProfileItem } from './read.ts';

beforeEach(truncateAll);

async function world() {
  const local = await seedInstance('feddit.test');
  const lemmy = await seedInstance('lemmy.test', false);
  const viewer = await seedPerson(local, 'viewer');
  const mod = await seedPerson(local, 'mod');
  const admin = await seedPerson(local, 'boss', { admin: true });
  const alice = await seedPerson(local, 'Alice');
  const remote = await seedActor(lemmy, 'Person', 'rem', { summaryHtml: '<p>hello</p>', fetchedAt: new Date('2026-11-08T00:00:00Z') });
  const news = await seedActor(local, 'Group', 'news');
  const adult = await seedActor(local, 'Group', 'adult', { sensitive: true });
  const as = (person: { id: string }) => ({ actorId: person.id, siteRole: 'user' as const });
  return { local, lemmy, viewer, mod, admin, alice, remote, news, adult, as };
}

const titleOf = (item: ProfileItem) => (item.kind === 'post' ? item.post.title : item.comment.post.title + '/' + item.comment.view.id);

describe('readProfile', () => {
  test('a local person: handle in any case, bio, counts, badges, no home', async () => {
    const w = await world();
    await writer().update(actors).set({ summaryMd: 'I **write**', displayName: 'Alice A' }).where(eq(actors.id, w.alice.id));
    await seedModerator(w.news, w.alice);
    const post = await seedPost(w.local, w.news, w.alice);
    await seedComment(w.local, post, w.alice);
    await seedPost(w.local, w.news, w.alice, { deletedAt: new Date() });

    const profile = await readProfile('alice', w.as(w.viewer));
    expect(profile).toMatchObject({
      actor: { handle: 'Alice', displayName: 'Alice A', kind: 'Person', local: true },
      bio: { kind: 'markdown', source: 'I **write**' },
      counts: { posts: 1, comments: 1 },
      badges: { admin: false, moderator: true, bot: false, you: false },
      home: null,
      state: 'live',
      blocked: null,
      moderatedCommunities: [],
      indexable: true,
    });
    expect(await readProfile('@alice@feddit.test', null)).toMatchObject({ actor: { id: w.alice.id } });
    expect((await readProfile('Alice', w.as(w.alice)))?.badges.you).toBe(true);
  });

  test('the person and the moderated communities carry only the public reference fields', async () => {
    const w = await world();
    await seedModerator(w.news, w.viewer);
    await seedPost(w.local, w.news, w.admin);
    const profile = await readProfile('boss', w.as(w.viewer));
    const publicKeys = ['apId', 'displayName', 'handle', 'id', 'kind', 'local', 'name'];
    expect(Object.keys(profile!.actor).sort()).toEqual(publicKeys);
    expect(profile!.moderatedCommunities.map((ref) => Object.keys(ref).sort())).toEqual([publicKeys]);
    // Nothing of the account (user id, role, two-factor) or the stored row (raw JSON, keys, timestamps) is in it.
    expect(JSON.stringify(profile)).not.toMatch(/userId|"role"|twoFactor|"raw"|createdAt|summaryMd/);
  });

  test('a remote person has a home and refresh time; the bio is HTML', async () => {
    const w = await world();
    const profile = await readProfile('rem@lemmy.test', null);
    expect(profile).toMatchObject({
      actor: { handle: 'rem@lemmy.test', local: false },
      bio: { kind: 'html', html: '<p>hello</p>' },
      home: { host: 'lemmy.test', refreshedAt: '2026-11-08T00:00:00.000Z' },
    });
    expect(await readProfile('rem', null)).toBeNull();
    expect(w.remote.id).toBeTruthy();
  });

  test('admin badge needs two-factor; a bot is a Service', async () => {
    const w = await world();
    expect((await readProfile('boss', null))?.badges.admin).toBe(true);
    const lazy = await seedPerson(w.local, 'lazy', { admin: true, twoFactor: false });
    expect((await readProfile(lazy.name, null))?.badges.admin).toBe(false);
    await seedActor(w.lemmy, 'Service', 'helper');
    expect((await readProfile('helper@lemmy.test', null))?.badges.bot).toBe(true);
  });

  test('communities, the instance actor and unknown or malformed handles are not profiles', async () => {
    const w = await world();
    await seedActor(w.local, 'Application', 'feddit.test');
    for (const handle of ['news', 'feddit.test', 'nobody', '', 'a b', 'x@y@z', 'alice@'])
      expect(await readProfile(handle, null), handle).toBeNull();
  });

  test('a deleted account is returned without its text', async () => {
    const w = await world();
    await writer()
      .update(actors)
      .set({ deletedAt: new Date(), summaryMd: 'secret', iconUrl: 'https://x.test/a.png' })
      .where(eq(actors.id, w.alice.id));
    await seedPost(w.local, w.news, w.alice);
    expect(await readProfile('Alice', null)).toMatchObject({
      state: 'deleted',
      bio: null,
      iconUrl: null,
      counts: { posts: 0, comments: 0 },
      moderatedCommunities: [],
    });
  });

  test('blocked: directly or by instance, for the blocker only', async () => {
    const w = await world();
    await seedBlock(w.viewer, w.alice);
    await seedBlock(w.viewer, { instance: w.lemmy });
    expect((await readProfile('Alice', w.as(w.viewer)))?.blocked).toBe('actor');
    expect((await readProfile('rem@lemmy.test', w.as(w.viewer)))?.blocked).toBe('instance');
    expect((await readProfile('Alice', w.as(w.mod)))?.blocked).toBeNull();
    expect((await readProfile('Alice', null))?.blocked).toBeNull();
  });

  test('the counts are what the tabs list for this viewer: no removed community, nothing gated, Hide NSFW for comments', async () => {
    const w = await world();
    const closed = await seedActor(w.local, 'Group', 'closed');
    await seedCommunityRemoval(closed);
    const live = await seedPost(w.local, w.news, w.alice);
    const flagged = await seedPost(w.local, w.news, w.alice, { sensitive: true });
    await seedPost(w.local, w.adult, w.alice);
    const gone = await seedPost(w.local, closed, w.alice);
    await seedComment(w.local, live, w.alice);
    await seedComment(w.local, flagged, w.alice);
    await seedComment(w.local, gone, w.alice);
    await declareAge(w.viewer);
    const counted = async (viewer: { id: string } | null, nsfw: NsfwChoice) =>
      (await readProfile('Alice', viewer && w.as(viewer), undefined, nsfw))?.counts;
    const listed = async (viewer: { id: string } | null, nsfw: NsfwChoice) => {
      const tab = async (tab: 'posts' | 'comments') =>
        (await readActivity({ personId: w.alice.id, tab, sort: 'new', nsfw }, viewer && w.as(viewer))).items.length;
      return { posts: await tab('posts'), comments: await tab('comments') };
    };
    // Signed out, or without a 16+ declaration: what nothing flags, and never the removed community.
    expect(await counted(null, showNsfw)).toEqual({ posts: 1, comments: 1 });
    expect(await counted(w.mod, showNsfw)).toEqual({ posts: 1, comments: 1 });
    // Declared: flagged posts list behind their cover; a comment under one only when this browser shows it.
    expect(await counted(w.viewer, hideNsfw)).toEqual({ posts: 3, comments: 1 });
    expect(await counted(w.viewer, showNsfw)).toEqual({ posts: 3, comments: 2 });
    for (const [viewer, nsfw] of [
      [null, hideNsfw],
      [w.mod, showNsfw],
      [w.viewer, hideNsfw],
      [w.viewer, showNsfw],
    ] as const)
      expect(await counted(viewer, nsfw)).toEqual(await listed(viewer, nsfw));
    // Someone the viewer blocks: none of their posts, as the tab lists none.
    await seedBlock(w.mod, w.alice);
    expect((await counted(w.mod, showNsfw))?.posts).toBe(0);
    expect(await counted(w.mod, showNsfw)).toEqual(await listed(w.mod, showNsfw));
  });

  test('blocking a person or their instance hides their comments on other people’s posts from the counts and the tab', async () => {
    const w = await world();
    // Mod's post, which the blocker still sees; Alice's comment under it, and the remote person's.
    const others = await seedPost(w.local, w.news, w.mod);
    await seedComment(w.local, others, w.alice);
    await seedComment(w.lemmy, others, w.remote);
    const comments = async (handle: string, viewer: { id: string }) => ({
      counted: (await readProfile(handle, w.as(viewer)))?.counts.comments,
      listed: (await readActivity({ personId: handle === 'Alice' ? w.alice.id : w.remote.id, tab: 'comments', sort: 'new' }, w.as(viewer)))
        .items.length,
    });
    await seedBlock(w.viewer, w.alice);
    await seedBlock(w.viewer, { instance: w.lemmy });
    expect(await comments('Alice', w.viewer)).toEqual({ counted: 0, listed: 0 });
    expect(await comments('rem@lemmy.test', w.viewer)).toEqual({ counted: 0, listed: 0 });
    // Someone who blocks neither sees both, as before.
    expect(await comments('Alice', w.mod)).toEqual({ counted: 1, listed: 1 });
    expect(await comments('rem@lemmy.test', w.mod)).toEqual({ counted: 1, listed: 1 });
  });

  test('moderated communities leave out one an admin removed, as everything else does', async () => {
    const w = await world();
    const closed = await seedActor(w.local, 'Group', 'closed');
    for (const community of [w.news, closed]) {
      await seedModerator(community, w.mod);
      await seedPost(w.local, community, w.alice);
    }
    await seedCommunityRemoval(closed);
    expect((await readProfile('Alice', w.as(w.mod)))?.moderatedCommunities.map((c) => c.name)).toEqual(['news']);
  });

  test('moderated communities leave out a sensitive one until the moderator declared 16+, as the tabs beside them do', async () => {
    const w = await world();
    for (const community of [w.news, w.adult]) {
      await seedModerator(community, w.mod);
      await seedPost(w.local, community, w.alice);
    }
    const names = async () => (await readProfile('Alice', w.as(w.mod)))?.moderatedCommunities.map((c) => c.name);
    expect(await names()).toEqual(['news']);
    await declareAge(w.mod);
    expect(await names()).toEqual(['adult', 'news']);
  });

  test('moderated communities: the viewer moderates and the person has live content, at most five', async () => {
    const w = await world();
    const communities = [];
    for (let n = 0; n < 7; n++) {
      const c = await seedActor(w.local, 'Group', `c${n}`);
      communities.push(c);
      await seedModerator(c, w.mod);
      await seedPost(w.local, c, w.alice);
    }
    const quiet = await seedActor(w.local, 'Group', 'quiet');
    await seedModerator(quiet, w.mod);
    const other = await seedActor(w.local, 'Group', 'other');
    await seedPost(w.local, other, w.alice);
    const profile = await readProfile('Alice', w.as(w.mod));
    expect(profile?.moderatedCommunities.map((c) => c.name)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
    expect((await readProfile('Alice', w.as(w.viewer)))?.moderatedCommunities).toEqual([]);
    expect((await readProfile('Alice', null))?.moderatedCommunities).toEqual([]);
  });
});

describe('liftableBans', () => {
  test('where the person is banned now and the viewer may lift it, as mod.unban decides', async () => {
    const w = await world();
    const names = async (viewer: { id: string }, siteRole: 'user' | 'admin' = 'user') =>
      (await liftableBans({ actorId: viewer.id, siteRole }, w.alice.id)).map((c) => c.name);
    const group = (name: string) => seedActor(w.local, 'Group', name);
    const [old, closed, gone, theirs, own] = [
      await group('old'),
      await group('closed'),
      await group('gone'),
      await group('theirs'),
      await group('own'),
    ];
    for (const community of [w.news, old, closed, gone, own]) await seedModerator(community, w.mod);
    // Banned with no content left anywhere still counts: unlike moderatedCommunities, no live content is needed.
    await seedBan(w.news, w.alice);
    await seedBan(old, w.alice, { expiresAt: new Date(Date.now() - 60_000) });
    await seedBan(closed, w.alice);
    await seedCommunityRemoval(closed);
    await seedBan(gone, w.alice);
    await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, gone.id));
    await seedBan(theirs, w.alice);
    // A moderator banned from their own community cannot lift there.
    await seedBan(own, w.alice);
    await seedBan(own, w.mod);

    expect(await names(w.mod)).toEqual(['news']);
    expect(await names(w.admin, 'admin')).toEqual(['news', 'own', 'theirs']);
    expect(await names(w.viewer)).toEqual([]);
    expect(await names(w.alice)).toEqual([]);
  });
});

describe('readActivity', () => {
  test('tabs: posts, comments, and both merged newest first', async () => {
    const w = await world();
    const p1 = await seedFeedPost(w.local, w.news, w.alice, { ago: 5_000, title: 'p1' });
    await seedComment(w.local, p1, w.alice, { publishedAt: new Date(Date.now() - 4_000), bodyMd: 'c1' });
    await seedFeedPost(w.local, w.news, w.alice, { ago: 3_000, title: 'p2' });
    const other = await seedFeedPost(w.local, w.news, w.viewer, { ago: 9_000, title: 'not hers' });
    await seedComment(w.local, other, w.alice, { publishedAt: new Date(Date.now() - 2_000), bodyMd: 'c2' });
    await seedComment(w.local, other, w.viewer, { bodyMd: 'not hers' });
    await seedComment(w.local, other, w.alice, { bodyMd: 'gone', deletedAt: new Date() });
    const read = async (tab: 'overview' | 'posts' | 'comments') =>
      (await readActivity({ personId: w.alice.id, tab, sort: 'new' }, null)).items;

    expect((await read('posts')).map(titleOf)).toEqual(['p2', 'p1']);
    const comments = await read('comments');
    expect(comments.map((i) => (i.kind === 'comment' ? i.comment.body : null))).toEqual([
      { kind: 'markdown', source: 'c2' },
      { kind: 'markdown', source: 'c1' },
    ]);
    expect(comments[0]).toMatchObject({
      comment: { post: { title: 'not hers' }, community: { name: 'news' }, view: { author: { name: 'Alice' }, depth: 0 } },
    });
    expect((await read('overview')).map((i) => (i.kind === 'post' ? i.post.title : (i.comment.body as { source: string }).source))).toEqual(
      ['c2', 'p2', 'c1', 'p1'],
    );
  });

  test('paging walks every item once, by date and by score, in each tab', async () => {
    const w = await world();
    const posts = [];
    for (let n = 0; n < 7; n++)
      posts.push(await seedFeedPost(w.local, w.news, w.alice, { ago: (n + 1) * 1_000, up: n % 3, title: `p${n}` }));
    for (let n = 0; n < 6; n++)
      await seedComment(w.local, posts[0]!, w.alice, { publishedAt: new Date(Date.now() - 500 - n * 700), upvotes: n % 4 });
    for (const sort of ['new', 'top'] as const)
      for (const [tab, expected] of [
        ['overview', 13],
        ['posts', 7],
        ['comments', 6],
      ] as const) {
        const seen: string[] = [];
        let cursor: string | undefined;
        for (let pages = 0; pages < 20; pages++) {
          const page = await readActivity({ personId: w.alice.id, tab, sort, cursor, limit: 4 }, null);
          seen.push(...page.items.map((i) => (i.kind === 'post' ? i.post.id : i.comment.view.id)));
          if (!page.next) break;
          cursor = page.next;
        }
        expect(new Set(seen).size, `${sort} ${tab}`).toBe(expected);
        expect(seen, `${sort} ${tab}`).toHaveLength(expected);
      }
  });

  test('Top orders by score', async () => {
    const w = await world();
    await seedFeedPost(w.local, w.news, w.alice, { up: 1, title: 'low' });
    await seedFeedPost(w.local, w.news, w.alice, { up: 5, title: 'high' });
    expect((await readActivity({ personId: w.alice.id, tab: 'posts', sort: 'top' }, null)).items.map(titleOf)).toEqual(['high', 'low']);
  });

  test('removed, deleted and removed-community content is left out', async () => {
    const w = await world();
    await seedFeedPost(w.local, w.news, w.alice, { title: 'shown' });
    await seedFeedPost(w.local, w.news, w.alice, { title: 'removed', removedAt: new Date() });
    await seedFeedPost(w.local, w.news, w.alice, { title: 'deleted', deletedAt: new Date() });
    const gone = await seedActor(w.local, 'Group', 'gone', { deletedAt: new Date() });
    await seedFeedPost(w.local, gone, w.alice, { title: 'in a deleted community' });
    expect((await readActivity({ personId: w.alice.id, tab: 'posts', sort: 'new' }, null)).items.map(titleOf)).toEqual(['shown']);
  });

  test('the NSFW gate applies to posts and to comments on them', async () => {
    const w = await world();
    const gated = await seedFeedPost(w.local, w.adult, w.alice, { title: 'gated' });
    await seedComment(w.local, gated, w.alice, { bodyMd: 'on gated' });
    await seedFeedPost(w.local, w.news, w.alice, { title: 'plain' });
    await declareAge(w.viewer);
    const titles = async (viewer: { id: string } | null) =>
      (await readActivity({ personId: w.alice.id, tab: 'overview', sort: 'new' }, viewer && w.as(viewer))).items.length;
    expect(await titles(null)).toBe(1);
    expect(await titles(w.mod)).toBe(1);
    expect(await titles(w.viewer)).toBe(2);
  });

  test("a choice for the Posts tab (the API's) leaves flagged posts out unless it shows them, and opens nothing undeclared", async () => {
    const w = await world();
    await seedFeedPost(w.local, w.adult, w.alice, { title: 'in adult' });
    await seedFeedPost(w.local, w.news, w.alice, { title: 'flagged', nsfl: true });
    await seedFeedPost(w.local, w.news, w.alice, { title: 'plain' });
    const titles = async (viewer: { id: string }, postsNsfw?: NsfwChoice) =>
      (await readActivity({ personId: w.alice.id, tab: 'posts', sort: 'new', postsNsfw }, w.as(viewer))).items.map((item) =>
        item.kind === 'post' ? item.post.title : '',
      );
    expect(await titles(w.viewer, showNsfw)).toEqual(['plain']);
    await declareAge(w.viewer);
    expect(await titles(w.viewer)).toEqual(['plain', 'flagged', 'in adult']);
    expect(await titles(w.viewer, hideNsfw)).toEqual(['plain']);
    expect(await titles(w.viewer, showNsfw)).toEqual(['plain', 'flagged', 'in adult']);
  });

  test('Hide NSFW keeps a declared viewer from comments under a flagged post or community, unless this browser shows it', async () => {
    const w = await world();
    const inAdult = await seedFeedPost(w.local, w.adult, w.alice, { title: 'in adult' });
    const flagged = await seedFeedPost(w.local, w.news, w.alice, { title: 'flagged', nsfl: true });
    const plain = await seedFeedPost(w.local, w.news, w.alice, { title: 'plain' });
    await seedComment(w.local, inAdult, w.alice, { bodyMd: 'in adult' });
    await seedComment(w.local, flagged, w.alice, { bodyMd: 'flagged' });
    await seedComment(w.local, plain, w.alice, { bodyMd: 'plain' });
    await declareAge(w.viewer);
    const shown = async (nsfw?: NsfwChoice) =>
      (await readActivity({ personId: w.alice.id, tab: 'comments', sort: 'new', ...(nsfw && { nsfw }) }, w.as(w.viewer))).items.map(
        (item) => (item.kind === 'comment' ? item.comment.post.title : item.post.title),
      );
    expect(await shown()).toEqual(['plain']);
    expect(await shown(hideNsfw)).toEqual(['plain']);
    expect(await shown({ always: false, once: [w.adult.id] })).toEqual(['plain', 'in adult']);
    expect(await shown({ always: false, once: [w.news.id] })).toEqual(['plain', 'flagged']);
    expect(await shown(showNsfw)).toEqual(['plain', 'flagged', 'in adult']);
  });

  test("a blocked person's activity is hidden from the blocker only", async () => {
    const w = await world();
    const post = await seedFeedPost(w.local, w.news, w.alice, { title: 'hers' });
    await seedComment(w.local, post, w.alice);
    const count = async (viewer: { id: string }) =>
      (await readActivity({ personId: w.alice.id, tab: 'overview', sort: 'new' }, w.as(viewer))).items.length;
    await seedBlock(w.viewer, w.alice);
    expect(await count(w.viewer)).toBe(0);
    expect(await count(w.mod)).toBe(2);
  });

  test("comment votes are the viewer's own", async () => {
    const w = await world();
    const post = await seedFeedPost(w.local, w.news, w.alice);
    const comment = await seedComment(w.local, post, w.alice);
    const page = await readActivity({ personId: w.alice.id, tab: 'comments', sort: 'new' }, w.as(w.viewer));
    expect(page.items[0]).toMatchObject({ comment: { view: { id: comment.id, myVote: 0 } } });
  });
});
