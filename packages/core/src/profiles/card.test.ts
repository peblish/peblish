import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, test } from 'vitest';
import { siteBans } from '../bans/tables.ts';
import { hideNsfw } from '../communities/gate.ts';
import { actors } from '../db/tables/actors.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { seedComment, seedModerator, seedPost } from '../testing/seed-az.ts';
import { seedBlock } from '../testing/seed-e1.ts';
import { seedPerson } from '../testing/seed-f.ts';
import { seedActor, seedInstance } from '../testing/seed.ts';
import { readPersonForCard } from './card.ts';
import { readProfile } from './read.ts';

// A person's hover card reads what their profile page reads, for the same viewer, and nothing where
// the page shows no profile.

beforeEach(truncateAll);

async function world() {
  const local = await seedInstance('feddit.test');
  const lemmy = await seedInstance('lemmy.test', false);
  const viewer = await seedPerson(local, 'viewer');
  const alice = await seedPerson(local, 'alice');
  const remote = await seedActor(lemmy, 'Person', 'rem', { summaryHtml: '<p>hello</p>' });
  const news = await seedActor(local, 'Group', 'news');
  const post = await seedPost(local, news, alice);
  await seedComment(local, post, alice);
  await seedPost(local, news, alice, { removedAt: new Date() });
  const as = (person: { id: string }) => ({ actorId: person.id, siteRole: 'user' as const });
  return { local, lemmy, viewer, alice, remote, news, post, as };
}

describe('readPersonForCard', () => {
  test('a person the page shows: the profile reader’s answer for the same viewer, removed posts not counted', async () => {
    const w = await world();
    await writer().update(actors).set({ summaryMd: 'I **write**' }).where(eq(actors.id, w.alice.id));
    const found = await readPersonForCard('alice', w.as(w.viewer), hideNsfw, null);
    expect(found).toEqual({ profile: await readProfile('alice', w.as(w.viewer), undefined, hideNsfw), moderated: null });
    expect(found?.profile.counts).toEqual({ posts: 1, comments: 1 });
    expect(await readPersonForCard('rem@lemmy.test', null, hideNsfw, null)).toMatchObject({
      profile: { actor: { handle: 'rem@lemmy.test' } },
    });
    expect(await readPersonForCard('nobody', null, hideNsfw, null)).toBeNull();
  });

  test('a deleted account: nothing, as its page shows only that it was deleted', async () => {
    const w = await world();
    await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, w.alice.id));
    expect(await readPersonForCard('alice', w.as(w.viewer), hideNsfw, null)).toBeNull();
    expect(await readPersonForCard('alice', null, hideNsfw, null)).toBeNull();
  });

  test('a person the viewer blocks, directly or through their instance: nothing', async () => {
    const w = await world();
    await seedBlock(w.viewer, w.alice);
    await seedBlock(w.viewer, { instance: w.lemmy });
    expect(await readPersonForCard('alice', w.as(w.viewer), hideNsfw, null)).toBeNull();
    expect(await readPersonForCard('rem@lemmy.test', w.as(w.viewer), hideNsfw, null)).toBeNull();
    // Signed out, or for someone else, the page shows them, and so does the card.
    expect(await readPersonForCard('alice', null, hideNsfw, null)).not.toBeNull();
  });

  test('a person banned from the site: what their page shows, and no more', async () => {
    const w = await world();
    await writer().insert(siteBans).values({ actorId: w.alice.id, source: 'local', removeContent: true });
    expect(await readPersonForCard('alice', w.as(w.viewer), hideNsfw, null)).toEqual({
      profile: await readProfile('alice', w.as(w.viewer), undefined, hideNsfw),
      moderated: null,
    });
  });

  test('the row: its community when the viewer moderates it now, and nothing about anyone else', async () => {
    const w = await world();
    const at = { post: w.post.id };
    expect((await readPersonForCard('alice', w.as(w.viewer), hideNsfw, at))?.moderated).toBeNull();
    await seedModerator(w.news, w.alice);
    // The person's own role is the row's badge, not the card's: it is not read here.
    expect((await readPersonForCard('alice', w.as(w.viewer), hideNsfw, at))?.moderated).toBeNull();
    await seedModerator(w.news, w.viewer);
    expect((await readPersonForCard('alice', w.as(w.viewer), hideNsfw, at))?.moderated).toEqual({ id: w.news.id, handle: 'news' });
    expect((await readPersonForCard('alice', null, hideNsfw, at))?.moderated).toBeNull();
    // A moderator banned from the site moderates nothing.
    await writer().insert(siteBans).values({ actorId: w.viewer.id, source: 'local' });
    expect((await readPersonForCard('alice', w.as(w.viewer), hideNsfw, at))?.moderated).toBeNull();
    expect(
      (await readPersonForCard('alice', w.as(w.alice), hideNsfw, { post: '00000000-0000-7000-8000-000000000000' }))?.moderated,
    ).toBeNull();
  });
});
