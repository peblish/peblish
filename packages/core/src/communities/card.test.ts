import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, test } from 'vitest';
import { actors } from '../db/tables/actors.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { seedBan, seedCommunityRemoval, seedModerator, seedPost } from '../testing/seed-az.ts';
import { declareAge } from '../testing/seed-b1.ts';
import { seedBlock } from '../testing/seed-e1.ts';
import { seedPerson } from '../testing/seed-f.ts';
import { seedActor, seedInstance } from '../testing/seed.ts';
import { readCommunityForCard } from './card.ts';
import { hideNsfw, showNsfw } from './gate.ts';
import { readCommunityPage } from './page.ts';

// A community's hover card reads what its page reads, for the same viewer, and nothing where the
// page would show nothing.

beforeEach(truncateAll);

async function world() {
  const local = await seedInstance('feddit.test');
  const lemmy = await seedInstance('lemmy.test', false);
  const viewer = await seedPerson(local, 'viewer');
  const author = await seedPerson(local, 'author');
  const news = await seedActor(local, 'Group', 'news', { summaryMd: 'The **news**.' });
  const adult = await seedActor(local, 'Group', 'adult', { sensitive: true, summaryMd: 'Adult sidebar' });
  const lab = await seedActor(lemmy, 'Group', 'lab', { summaryHtml: '<p>The remote lab.</p>' });
  await seedModerator(news, author);
  await seedPost(local, news, author);
  const as = (person: { id: string }) => ({ actorId: person.id, siteRole: 'user' as const });
  return { local, lemmy, viewer, author, news, adult, lab, as };
}

describe('readCommunityForCard', () => {
  test('a community the page shows: the page reader’s answer for the same viewer, by handle', async () => {
    const w = await world();
    expect(await readCommunityForCard('news', w.as(w.viewer), hideNsfw)).toEqual(
      await readCommunityPage({ id: w.news.id }, w.as(w.viewer), undefined, { rewriteImageUrl: (url) => url }),
    );
    expect(await readCommunityForCard('lab@lemmy.test', null, hideNsfw)).toMatchObject({ actor: { handle: 'lab@lemmy.test' } });
    expect(await readCommunityForCard('missing', null, hideNsfw)).toBeNull();
  });

  test('an NSFW community: nothing for a signed-out or undeclared viewer, or one who hides NSFW', async () => {
    const w = await world();
    expect(await readCommunityForCard('adult', null, showNsfw)).toBeNull();
    expect(await readCommunityForCard('adult', w.as(w.viewer), showNsfw)).toBeNull();
    await declareAge(w.viewer);
    expect(await readCommunityForCard('adult', w.as(w.viewer), hideNsfw)).toBeNull();
    expect(await readCommunityForCard('adult', w.as(w.viewer), { always: false, once: [w.adult.id] })).toMatchObject({
      actor: { id: w.adult.id },
    });
  });

  test('a deleted or removed community: nothing, as its page is a 404', async () => {
    const w = await world();
    await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, w.news.id));
    await seedCommunityRemoval(w.lab);
    expect(await readCommunityForCard('news', w.as(w.viewer), hideNsfw)).toBeNull();
    expect(await readCommunityForCard('lab@lemmy.test', w.as(w.viewer), hideNsfw)).toBeNull();
  });

  test('a community the viewer blocks, or whose instance they block: nothing', async () => {
    const w = await world();
    await seedBlock(w.viewer, w.news);
    await seedBlock(w.viewer, { instance: w.lemmy });
    expect(await readCommunityForCard('news', w.as(w.viewer), hideNsfw)).toBeNull();
    expect(await readCommunityForCard('lab@lemmy.test', w.as(w.viewer), hideNsfw)).toBeNull();
    // Someone else's blocks change nothing for this viewer.
    expect(await readCommunityForCard('news', w.as(w.author), hideNsfw)).not.toBeNull();
  });

  test('a viewer banned from the community: the page’s answer, which says so', async () => {
    const w = await world();
    await seedBan(w.news, w.viewer);
    expect(await readCommunityForCard('news', w.as(w.viewer), hideNsfw)).toMatchObject({ banned: true, canPost: false });
  });
});
