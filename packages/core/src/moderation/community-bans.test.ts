import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { moderatorCache } from '../authz/moderators-cache.ts';
import { communityModerators } from '../db/tables/moderation.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { seedBan, seedModerator } from '../testing/seed-az.ts';
import { localUser, seedActor, seedInstance } from '../testing/seed.ts';
import { readCommunityBans } from './community-bans.ts';

beforeEach(truncateAll);

test("a community's bans in force, newest first and paged, for its moderators only", async () => {
  const local = await seedInstance('feddit.test');
  const lemmy = await seedInstance('lemmy.test', false);
  const mira = await seedActor(local, 'Person', 'mira');
  const stranger = await seedActor(local, 'Person', 'stranger');
  const technik = await seedActor(local, 'Group', 'technik');
  await seedModerator(technik, mira);
  const [first, second, remote, lapsed] = [
    await seedActor(local, 'Person', 'first'),
    await seedActor(local, 'Person', 'second'),
    await seedActor(lemmy, 'Person', 'faraway'),
    await seedActor(local, 'Person', 'lapsed'),
  ];
  await seedBan(technik, first, { reason: 'Spam', bannedBy: mira.id, createdAt: new Date('2026-12-01T00:00:00Z') });
  await seedBan(technik, second, { createdAt: new Date('2026-12-02T00:00:00Z'), expiresAt: new Date(Date.now() + 86_400_000) });
  await seedBan(technik, remote, { createdAt: new Date('2026-12-03T00:00:00Z') });
  await seedBan(technik, lapsed, { expiresAt: new Date(Date.now() - 60_000) });

  expect(await readCommunityBans(localUser(stranger.id), technik.id, { limit: 10 })).toEqual({
    ok: false,
    reason: 'mod.moderator_required',
  });
  expect(await readCommunityBans({ kind: 'anonymous' }, technik.id, { limit: 10 })).toEqual({ ok: false, reason: 'auth.required' });
  expect(await readCommunityBans(localUser(mira.id), mira.id, { limit: 10 })).toEqual({ ok: false, reason: 'target.not_found' });

  const page = await readCommunityBans(localUser(mira.id), technik.id, { limit: 2 });
  if (!page.ok) throw new Error(page.reason);
  expect(page.bans.map((ban) => ban.person.handle)).toEqual(['faraway@lemmy.test', 'second', 'first']);
  const after = page.bans[1]!.position;
  const rest = await readCommunityBans(localUser(mira.id), technik.id, { limit: 2, after });
  expect(rest.ok && rest.bans.map((ban) => [ban.person.handle, ban.reason, ban.bannedBy?.handle, ban.expiresAt])).toEqual([
    ['first', 'Spam', 'mira', null],
  ]);
});

test('a moderator whose role was taken away reads no bans at once, whatever the moderator cache still holds', async () => {
  const local = await seedInstance('feddit.test');
  const mira = await seedActor(local, 'Person', 'mira');
  const technik = await seedActor(local, 'Group', 'technik');
  await seedModerator(technik, mira);
  expect(await readCommunityBans(localUser(mira.id), technik.id, { limit: 10 })).toEqual({ ok: true, bans: [] });
  expect(moderatorCache().get(technik.id, mira.id)).toBe('moderator');
  await writer().delete(communityModerators).where(eq(communityModerators.moderatorId, mira.id));
  expect(await readCommunityBans(localUser(mira.id), technik.id, { limit: 10 })).toEqual({ ok: false, reason: 'mod.moderator_required' });
});
