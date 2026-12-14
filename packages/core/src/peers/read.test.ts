import { beforeEach, expect, test } from 'vitest';
import { truncateAll } from '../testing/db.ts';
import { admin, seedAdmin } from '../testing/seed-az.ts';
import { localUser, seedActor, seedInstance } from '../testing/seed.ts';
import { listPeers, pagePeers, readPeer } from './read.ts';
import { updatePeerAs } from './service.ts';

beforeEach(truncateAll);

test('every known peer is listed with its people and controls; a new peer has its media shown and this server is left out', async () => {
  const local = await seedInstance('feddit.test');
  const lemmy = await seedInstance('lemmy.test', false);
  await seedInstance('piefed.test', false);
  const andrew = await seedAdmin(local, 'Andrew');
  await seedActor(lemmy, 'Person', 'wasp');
  await seedActor(lemmy, 'Person', 'hornet');
  await seedActor(lemmy, 'Group', 'lab');
  expect(
    await updatePeerAs(admin(andrew.id), 'lemmy.test', { media: 'quarantined', inboxPaused: true, reason: 'Spam wave' }),
  ).toMatchObject({
    ok: true,
  });
  expect(await updatePeerAs(admin(andrew.id), 'feddit.test', { blocked: true })).toEqual({ ok: false, reason: 'peer.local_instance' });
  expect(await updatePeerAs(admin(andrew.id), 'nope', { blocked: true })).toEqual({ ok: false, reason: 'peer.invalid_domain' });
  const listed = await listPeers(admin(andrew.id));
  if (!listed.ok) throw new Error(`refused: ${listed.reason}`);
  expect(listed.trusted).toEqual([]);
  expect(listed.peers.map((row) => [row.domain, row.people, row.media, row.inboxPaused, row.blocked, row.reason, row.dormant])).toEqual([
    ['lemmy.test', 2, 'quarantined', true, false, 'Spam wave', false],
    ['piefed.test', 0, 'approved', false, false, null, false],
  ]);
});

test('the peers page by domain, and one peer reads by its id', async () => {
  const local = await seedInstance('feddit.test');
  const andrew = await seedAdmin(local, 'Andrew');
  const mbin = await seedInstance('mbin.test', false);
  for (const domain of ['lemmy.test', 'piefed.test']) await seedInstance(domain, false);
  const domains = async (after: string | null) => {
    const page = await pagePeers(admin(andrew.id), { after, limit: 2 });
    if (!page.ok) throw new Error(page.reason);
    return page.peers.map((row) => row.domain);
  };
  expect(await domains(null)).toEqual(['lemmy.test', 'mbin.test', 'piefed.test']);
  expect(await domains('mbin.test')).toEqual(['piefed.test']);
  expect(await readPeer(admin(andrew.id), mbin.id)).toMatchObject({
    ok: true,
    peer: { domain: 'mbin.test', media: 'approved' },
    trusted: [],
  });
  expect(await readPeer(admin(andrew.id), local.id)).toMatchObject({ ok: true, peer: null });
  expect(await readPeer(localUser(andrew.id), mbin.id)).toEqual({ ok: false, reason: 'auth.admin_required' });
});
