import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { authorize } from '../authz/authorize.ts';
import { db } from '../db/read.ts';
import { authUser } from '../db/tables/auth.ts';
import { instances } from '../db/tables/instances.ts';
import { writer } from '../db/write.ts';
import { readModlog } from '../modlog/read.ts';
import { truncateAll } from '../testing/db.ts';
import { admin, gate, grantFor, outboxEvents, seedAdmin, someoneWaitsOnALock, writeCounts } from '../testing/seed-az.ts';
import { localUser, seedActor, seedInstance } from '../testing/seed.ts';
import { Refused } from '../tx/refused.ts';
import { tx } from '../tx/tx.ts';
import { peerControls } from './tables.ts';
import { PeerInput, updatePeer } from './update.ts';

beforeEach(truncateAll);

async function setup() {
  const instance = await seedInstance('feddit.test');
  const andrew = await seedAdmin(instance, 'Andrew');
  const member = await seedActor(instance, 'Person', 'member');
  return { instance, andrew, member, asAdmin: admin(andrew.id) };
}

const controls = async (domain: string) =>
  (
    await db()
      .select()
      .from(peerControls)
      .innerJoin(instances, eq(instances.id, peerControls.instanceId))
      .where(eq(instances.domain, domain))
  )[0];

test('peer.update: a two-factor admin may; everyone else gets auth.admin_required; this server and bad hosts are refused', async () => {
  const { andrew, member, asAdmin } = await setup();
  const ask = (principal: Parameters<typeof authorize>[1], domain: string) => authorize('peer.update', principal, { domain });
  expect(await ask(localUser(member.id), 'lemmy.test')).toEqual({ ok: false, reason: 'auth.admin_required' });
  expect(await ask({ kind: 'local', actorId: andrew.id, siteRole: 'user' }, 'lemmy.test')).toEqual({
    ok: false,
    reason: 'auth.admin_required',
  });
  expect(await ask({ kind: 'remote', actorId: member.id, announcedBy: null }, 'lemmy.test')).toEqual({
    ok: false,
    reason: 'auth.admin_required',
  });
  expect(await ask(asAdmin, 'feddit.test')).toEqual({ ok: false, reason: 'peer.local_instance' });
  for (const bad of ['', 'Lemmy.test', 'https://lemmy.test', 'lemmy.test/x', 'localhost', 'a b.test'])
    expect(await ask(asAdmin, bad), bad).toEqual({ ok: false, reason: 'peer.invalid_domain' });
  expect(await ask(asAdmin, 'lemmy.test')).toMatchObject({ ok: true, grant: { authority: { kind: 'site-admin', actorId: andrew.id } } });
});

test('peer.update: the instance may while importing (the cutover), and only then; its own host and bad hosts are still refused', async () => {
  const { instance } = await setup();
  const self = await seedActor(instance, 'Application', 'feddit.test', { apId: 'https://feddit.test/' });
  const as = (job: 'import' | 'registration' | 'scheduled') => ({ kind: 'system', actorId: self.id, job }) as const;
  const ask = (job: 'import' | 'registration' | 'scheduled', domain: string) => authorize('peer.update', as(job), { domain });
  expect(await ask('import', 'lemmy.test')).toMatchObject({
    ok: true,
    grant: { authority: { kind: 'system', actorId: self.id, job: 'import', ref: null } },
  });
  expect(await ask('registration', 'lemmy.test')).toEqual({ ok: false, reason: 'auth.admin_required' });
  expect(await ask('scheduled', 'lemmy.test')).toEqual({ ok: false, reason: 'auth.admin_required' });
  expect(await ask('import', 'feddit.test')).toEqual({ ok: false, reason: 'peer.local_instance' });
  expect(await ask('import', 'Lemmy.test')).toEqual({ ok: false, reason: 'peer.invalid_domain' });
  // The rechecked mutation runs under that grant and writes the block.
  await updatePeer(await grantFor('peer.update', as('import'), { domain: 'lemmy.test' }), { blocked: true, reason: 'imported' });
  expect((await controls('lemmy.test'))?.peer_controls).toMatchObject({ blocked: true, changedBy: self.id });
});

test('an unseen host is added, controls are upserted, and one non-public modlog row and one event record the change', async () => {
  const { andrew, asAdmin } = await setup();
  const quarantine = await updatePeer(await grantFor('peer.update', asAdmin, { domain: 'lemmy.test' }), {
    media: 'quarantined',
    reason: 'no moderation contact',
  });
  const row = await controls('lemmy.test');
  expect(row?.peer_controls).toMatchObject({
    media: 'quarantined',
    inboxPaused: false,
    blocked: false,
    reason: 'no moderation contact',
    changedBy: andrew.id,
  });
  expect(row?.instances).toMatchObject({ local: false, origin: 'https://lemmy.test' });

  const pause = await updatePeer(await grantFor('peer.update', asAdmin, { domain: 'lemmy.test' }), { inboxPaused: true });
  const block = await updatePeer(await grantFor('peer.update', asAdmin, { domain: 'lemmy.test' }), { blocked: true, reason: ' ' });
  // A change with no reason (or a blank one) keeps the reason stored before.
  expect((await controls('lemmy.test'))?.peer_controls).toMatchObject({
    media: 'quarantined',
    inboxPaused: true,
    blocked: true,
    purgedAt: null,
    reason: 'no moderation contact',
  });

  const log = await readModlog({}, { audience: 'staff' });
  expect(log.map((entry) => entry.id)).toEqual([block.modlogId, pause.modlogId, quarantine.modlogId]);
  // Each row records only the reason its own change gave.
  expect(log.map((entry) => entry.reason)).toEqual([null, null, 'no moderation contact']);
  expect(log[2]).toMatchObject({
    action: 'peer.update',
    public: false,
    communityId: null,
    targetApId: 'https://lemmy.test',
    details: { public: false, changes: { media: { before: 'approved', after: 'quarantined' } } },
  });
  expect(await readModlog({}, { audience: 'public' })).toEqual([]);
  expect(await outboxEvents()).toMatchObject([
    { type: 'peer.updated', media: 'quarantined', inboxPaused: false, blocked: false },
    { type: 'peer.updated', media: 'quarantined', inboxPaused: true, blocked: false },
    { type: 'peer.updated', media: 'quarantined', inboxPaused: true, blocked: true },
  ]);
});

test('a change that fails its recheck writes nothing', async () => {
  const { asAdmin } = await setup();
  const grant = await grantFor('peer.update', asAdmin, { domain: 'lemmy.test' });
  await writer().update(authUser).set({ twoFactorEnabled: false });
  const before = await writeCounts();
  await expect(updatePeer(grant, { blocked: true })).rejects.toBeInstanceOf(Refused);
  expect(await writeCounts()).toEqual(before);
  expect(await controls('lemmy.test')).toBeUndefined();
});

test('two first updates of a peer at once: the second waits for the first and keeps its block', async () => {
  const { asAdmin } = await setup();
  // A peer already known (ensureInstance inserts nothing) with no controls row yet.
  await seedInstance('lemmy.test', false);
  const blocking = await grantFor('peer.update', asAdmin, { domain: 'lemmy.test' });
  const quarantining = await grantFor('peer.update', asAdmin, { domain: 'lemmy.test' });
  // The block runs first and holds its transaction open until the quarantine waits on it.
  const holding = gate();
  const release = gate();
  const block = tx(async (t) => {
    await updatePeer.within(t, blocking, { blocked: true });
    holding.open();
    await release.opened;
  });
  await holding.opened;
  const quarantine = updatePeer(quarantining, { media: 'quarantined' });
  try {
    await expect.poll(someoneWaitsOnALock).toBe(true);
  } finally {
    release.open();
  }
  await block;
  await quarantine;
  expect((await controls('lemmy.test'))?.peer_controls).toMatchObject({ blocked: true, media: 'quarantined' });
  expect((await outboxEvents()).map((event) => (event as { blocked?: boolean }).blocked)).toEqual([true, true]);
});

test('a reason with a NUL, which the database cannot store, fails the input every update asserts before writing', () => {
  expect(PeerInput.allows({ blocked: true, reason: 'Spam wave' })).toBe(true);
  expect(PeerInput.allows({ blocked: true, reason: 'Spam\u0000wave' })).toBe(false);
});
