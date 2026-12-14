import { beforeEach, expect, test } from 'vitest';
import { removeAs } from '../bans/service.ts';
import { writer } from '../db/write.ts';
import { actors } from '../db/tables/actors.ts';
import { eq } from 'drizzle-orm';
import { truncateAll } from '../testing/db.ts';
import { admin, seedModerator, seedPost } from '../testing/seed-az.ts';
import { localUser, seedActor, seedInstance } from '../testing/seed.ts';
import { readModeratorModlog } from './moderator.ts';
import { readModlogPage } from './page.ts';
import { modlogViewer } from './viewer.ts';

beforeEach(truncateAll);

async function world() {
  const local = await seedInstance('feddit.test');
  const mira = await seedActor(local, 'Person', 'mira');
  const tobi = await seedActor(local, 'Person', 'tobi');
  const author = await seedActor(local, 'Person', 'author');
  const technik = await seedActor(local, 'Group', 'technik');
  const art = await seedActor(local, 'Group', 'art');
  const gone = await seedActor(local, 'Group', 'gone');
  const lapsed = await seedActor(local, 'Group', 'lapsed');
  await seedModerator(technik, mira);
  await seedModerator(gone, mira);
  await seedModerator(lapsed, mira, { expiresAt: new Date(Date.now() - 60_000) });
  await seedModerator(art, tobi);
  await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, gone.id));
  const inTechnik = await seedPost(local, technik, author);
  const inArt = await seedPost(local, art, author);
  // A private removal in each community and a public one in art.
  await removeAs(localUser(mira.id), { kind: 'post', id: inTechnik.id }, { reason: 'Doxxing', public: false });
  await removeAs(localUser(tobi.id), { kind: 'post', id: inArt.id }, { reason: 'Doxxing', public: false });
  const artPost = await seedPost(local, art, author);
  await removeAs(localUser(tobi.id), { kind: 'post', id: artPost.id }, { reason: 'Spam' });
  return { mira, tobi, author, technik, art };
}

test('the viewer: live communities moderated now, the admin claim, nobody for a peer or a signed-out reader', async () => {
  const w = await world();
  expect(await modlogViewer(localUser(w.mira.id))).toEqual({ admin: false, moderates: [w.technik.id], actorId: w.mira.id });
  expect(await modlogViewer(admin(w.author.id))).toEqual({ admin: true, moderates: [], actorId: w.author.id });
  expect(await modlogViewer({ kind: 'anonymous' })).toBeNull();
  expect(await modlogViewer({ kind: 'remote', actorId: w.author.id, announcedBy: null })).toBeNull();
  // The page shows a moderator their own community's private row and nobody else's.
  const page = await readModlogPage({}, { viewer: await modlogViewer(localUser(w.mira.id)) });
  expect(page.entries.map((entry) => [entry.communityId, entry.public])).toEqual([
    [w.art.id, true],
    [w.technik.id, false],
  ]);
});

test("a moderator's modlog holds only their communities, private rows included; anyone else is refused", async () => {
  const w = await world();
  const mine = await readModeratorModlog(localUser(w.mira.id), { limit: 10 });
  expect(mine.ok && mine.lines.map((line) => [line.entry.communityId, line.entry.reason, line.staff])).toEqual([
    [w.technik.id, 'Doxxing', true],
  ]);
  expect(await readModeratorModlog(localUser(w.author.id), { limit: 10 })).toEqual({ ok: false, reason: 'mod.moderator_required' });
  expect(await readModeratorModlog(localUser(w.mira.id), { limit: 10, communityId: w.art.id })).toEqual({
    ok: false,
    reason: 'mod.moderator_required',
  });
  const art = await readModeratorModlog(localUser(w.tobi.id), { limit: 1, communityId: w.art.id, actions: ['mod.remove'] });
  expect(art.ok && art.lines.length === 1 && art.next !== null).toBe(true);
  const rest = art.ok && art.next ? await readModeratorModlog(localUser(w.tobi.id), { limit: 1, cursor: art.next }) : null;
  expect(rest?.ok && rest.lines.map((line) => line.entry.public)).toEqual([false]);
});
