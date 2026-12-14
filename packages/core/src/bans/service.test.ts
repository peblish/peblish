import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { setModeratorAs } from '../communities/moderators.ts';
import { db } from '../db/read.ts';
import { posts } from '../db/tables/content.ts';
import { readModlogPage } from '../modlog/page.ts';
import { truncateAll } from '../testing/db.ts';
import { admin, outboxEvents, seedAdmin, seedModerator, seedPost, writeCounts } from '../testing/seed-az.ts';
import { localUser, seedActor, seedInstance } from '../testing/seed.ts';
import { banAs, lockAs, pinAs, removeAs, restoreAs, siteBanAs, sitePinAs, siteUnpinAs, unbanAs, unlockAs, unpinAs } from './service.ts';

beforeEach(truncateAll);

async function world() {
  const local = await seedInstance('feddit.test');
  const moderator = await seedActor(local, 'Person', 'moderator');
  const owner = await seedActor(local, 'Person', 'owner');
  const author = await seedActor(local, 'Person', 'author');
  const stranger = await seedActor(local, 'Person', 'stranger');
  const boss = await seedAdmin(local, 'boss');
  const community = await seedActor(local, 'Group', 'technik');
  await seedModerator(community, moderator);
  await seedModerator(community, owner, { role: 'owner' });
  const post = await seedPost(local, community, author);
  return { local, moderator, owner, author, stranger, boss, community, post, mod: localUser(moderator.id) };
}

/** The outbox payloads, read as plain records. */
const events = async () => (await outboxEvents()) as Record<string, unknown>[];
const postRow = async (id: string) => (await db().select().from(posts).where(eq(posts.id, id)))[0]!;

test('a removal, a community ban and a site ban need a reason; the authority is checked first', async () => {
  const w = await world();
  const target = { kind: 'post', id: w.post.id } as const;
  const member = { communityId: w.community.id, targetActorId: w.author.id };
  const before = await writeCounts();
  expect(await removeAs(localUser(w.stranger.id), target, {})).toEqual({ ok: false, reason: 'mod.moderator_required' });
  expect(await removeAs(w.mod, target, { reason: '   ' })).toEqual({ ok: false, reason: 'reason.required' });
  expect(await banAs(w.mod, member, { expiresAt: null })).toEqual({ ok: false, reason: 'reason.required' });
  expect(await siteBanAs(admin(w.boss.id), w.author.id, { reason: null })).toEqual({ ok: false, reason: 'reason.required' });
  expect(await writeCounts()).toEqual(before);
  expect((await postRow(w.post.id)).removedAt).toBeNull();

  // Restoring and lifting a ban may go without one.
  expect(await removeAs(w.mod, target, { reason: 'Spam' })).toMatchObject({ ok: true });
  expect(await restoreAs(w.mod, target, {})).toMatchObject({ ok: true });
  expect(await banAs(w.mod, member, { reason: 'Spam' })).toMatchObject({ ok: true });
  expect(await unbanAs(w.mod, member, {})).toMatchObject({ ok: true });
});

test('lock, unlock, pin and unpin for a local moderator: refused to others, logged publicly and sent to peers', async () => {
  const w = await world();
  const before = await writeCounts();
  for (const act of [lockAs, pinAs]) {
    expect(await act(localUser(w.stranger.id), w.post.id)).toEqual({ ok: false, reason: 'mod.moderator_required' });
  }
  expect(await writeCounts()).toEqual(before);

  expect(await lockAs(w.mod, w.post.id, { reason: 'Heated' })).toMatchObject({ ok: true });
  expect(await lockAs(w.mod, w.post.id)).toEqual({ ok: false, reason: 'target.locked' });
  expect(await pinAs(w.mod, w.post.id)).toMatchObject({ ok: true });
  expect(await postRow(w.post.id)).toMatchObject({ locked: true, featuredCommunity: true });
  expect(await unlockAs(w.mod, w.post.id)).toMatchObject({ ok: true });
  expect(await unpinAs(w.mod, w.post.id, { public: false })).toMatchObject({ ok: true });
  expect(await postRow(w.post.id)).toMatchObject({ locked: false, featuredCommunity: false });

  // The relay federates local events (local: true); the private unpin stays out of the public log.
  expect((await events()).map((event) => [event.type, event.local, event.locked ?? event.featured])).toEqual([
    ['mod.lock', true, true],
    ['mod.feature', true, true],
    ['mod.lock', true, false],
    ['mod.feature', true, false],
  ]);
  const shown = await readModlogPage({ communityId: w.community.id }, { viewer: null });
  expect(shown.entries.map((entry) => entry.action)).toEqual(['mod.unlock', 'mod.pin', 'mod.lock']);
});

test("a community's pin is its own moderators': another community's moderator is refused", async () => {
  const w = await world();
  const other = await seedActor(w.local, 'Group', 'garten');
  const elsewhere = await seedActor(w.local, 'Person', 'gardener');
  await seedModerator(other, elsewhere);
  const before = await writeCounts();
  expect(await pinAs(localUser(elsewhere.id), w.post.id)).toEqual({ ok: false, reason: 'mod.moderator_required' });
  expect(await writeCounts()).toEqual(before);
});

test('a site admin pins a post to Home and takes it off; moderators and members are refused, and nothing federates', async () => {
  const w = await world();
  const before = await writeCounts();
  for (const act of [sitePinAs, siteUnpinAs]) {
    for (const who of [w.mod, localUser(w.owner.id), localUser(w.author.id)])
      expect(await act(who, w.post.id)).toEqual({ ok: false, reason: 'auth.admin_required' });
    expect(await act({ kind: 'anonymous' }, w.post.id)).toEqual({ ok: false, reason: 'auth.required' });
  }
  expect(await writeCounts()).toEqual(before);

  const boss = admin(w.boss.id);
  expect(await siteUnpinAs(boss, w.post.id)).toEqual({ ok: false, reason: 'target.not_pinned' });
  expect(await sitePinAs(boss, w.post.id)).toMatchObject({ ok: true });
  expect(await sitePinAs(boss, w.post.id)).toEqual({ ok: false, reason: 'target.pinned' });
  // The two pins are apart: a site pin leaves the community's alone.
  expect(await postRow(w.post.id)).toMatchObject({ featuredLocal: true, featuredCommunity: false });
  expect(await siteUnpinAs(boss, w.post.id)).toMatchObject({ ok: true });
  expect(await postRow(w.post.id)).toMatchObject({ featuredLocal: false });

  // scope 'local' is the event federation's relay leaves alone (relay.test.ts).
  expect((await events()).map((event) => [event.type, event.scope, event.featured])).toEqual([
    ['mod.feature', 'local', true],
    ['mod.feature', 'local', false],
  ]);
  const shown = await readModlogPage({ communityId: w.community.id }, { viewer: null });
  expect(shown.entries.map((entry) => entry.action)).toEqual(['mod.site_unpin', 'mod.site_pin']);
});

test("a site pin goes on a peer's post too, but never on a removed one", async () => {
  const w = await world();
  const peer = await seedInstance('peer.test', false);
  const hosted = await seedActor(peer, 'Group', 'elsewhere');
  const author = await seedActor(peer, 'Person', 'writer');
  const post = await seedPost(peer, hosted, author);
  const boss = admin(w.boss.id);
  expect(await sitePinAs(boss, post.id)).toMatchObject({ ok: true });
  expect(await removeAs(boss, { kind: 'post', id: w.post.id }, { reason: 'Spam' })).toMatchObject({ ok: true });
  expect(await sitePinAs(boss, w.post.id)).toEqual({ ok: false, reason: 'target.removed' });
});

test('a site admin locks and unlocks a post in a community this server hosts; a member of it may not', async () => {
  const w = await world();
  expect(await lockAs(localUser(w.author.id), w.post.id)).toEqual({ ok: false, reason: 'mod.moderator_required' });
  expect(await lockAs(admin(w.boss.id), w.post.id)).toMatchObject({ ok: true });
  expect((await postRow(w.post.id)).locked).toBe(true);
  expect(await unlockAs(localUser(w.author.id), w.post.id)).toEqual({ ok: false, reason: 'mod.moderator_required' });
  expect(await unlockAs(admin(w.boss.id), w.post.id)).toMatchObject({ ok: true });
  expect((await postRow(w.post.id)).locked).toBe(false);
});

test('lock and feature act only where this server hosts the community', async () => {
  const w = await world();
  const peer = await seedInstance('peer.test', false);
  const hosted = await seedActor(peer, 'Group', 'elsewhere');
  const author = await seedActor(peer, 'Person', 'writer');
  await seedModerator(hosted, w.moderator);
  const post = await seedPost(peer, hosted, author);
  const before = await writeCounts();
  for (const act of [lockAs, pinAs]) {
    expect(await act(localUser(w.stranger.id), post.id)).toEqual({ ok: false, reason: 'mod.moderator_required' });
    expect(await act(w.mod, post.id)).toEqual({ ok: false, reason: 'community.not_local' });
    expect(await act(admin(w.boss.id), post.id)).toEqual({ ok: false, reason: 'community.not_local' });
  }
  const marked = await seedPost(peer, hosted, author, { locked: true, featuredCommunity: true });
  for (const act of [unlockAs, unpinAs]) expect(await act(w.mod, marked.id)).toEqual({ ok: false, reason: 'community.not_local' });
  expect(await writeCounts()).toEqual(before);
  expect(await postRow(marked.id)).toMatchObject({ locked: true, featuredCommunity: true });
});

test("the owner's moderator changes reach the public modlog and federation", async () => {
  const w = await world();
  const subject = { communityId: w.community.id, actorId: w.stranger.id };
  expect(await setModeratorAs(w.mod, { ...subject, role: 'moderator' })).toEqual({ ok: false, reason: 'community.owner_required' });
  expect(await setModeratorAs(localUser(w.owner.id), { ...subject, role: 'moderator' })).toMatchObject({ ok: true });
  expect(await setModeratorAs(localUser(w.owner.id), { ...subject, role: null })).toMatchObject({ ok: true });
  const shown = await readModlogPage({ communityId: w.community.id }, { viewer: null });
  expect(shown.entries.map((entry) => entry.action)).toEqual(['community.set_moderator', 'community.set_moderator']);
  // The role is logged, so the modlog tells the removal (newest first) from the appointment.
  expect(shown.entries.map((entry) => entry.details.role)).toEqual([null, 'moderator']);
  expect((await events()).map((event) => [event.type, event.local, event.role])).toEqual([
    ['mod.role', true, 'moderator'],
    ['mod.role', true, null],
  ]);
});

test('an owner or an admin here adds and removes moderators but never makes, changes or removes an owner', async () => {
  const w = await world();
  const coOwner = await seedActor(w.local, 'Person', 'coowner');
  await seedModerator(w.community, coOwner, { role: 'owner' });
  const subject = (actorId: string, role: 'owner' | 'moderator' | null) => ({ communityId: w.community.id, actorId, role });
  const before = await writeCounts();
  for (const by of [localUser(w.owner.id), admin(w.boss.id)]) {
    expect(await setModeratorAs(by, subject(w.stranger.id, 'owner'))).toEqual({ ok: false, reason: 'community.owner_change_unavailable' });
    expect(await setModeratorAs(by, subject(w.moderator.id, 'owner'))).toEqual({ ok: false, reason: 'community.owner_change_unavailable' });
    expect(await setModeratorAs(by, subject(coOwner.id, 'moderator'))).toEqual({ ok: false, reason: 'community.owner_change_unavailable' });
    expect(await setModeratorAs(by, subject(coOwner.id, null))).toEqual({ ok: false, reason: 'community.owner_change_unavailable' });
  }
  expect(await writeCounts()).toEqual(before);
  expect(await setModeratorAs(admin(w.boss.id), subject(w.stranger.id, 'moderator'))).toMatchObject({ ok: true });
  expect(await setModeratorAs(localUser(w.owner.id), subject(w.moderator.id, null))).toMatchObject({ ok: true });
});
