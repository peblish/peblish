import type { ActingPrincipal } from '@peblish/schema/authz';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { listSiteBans, siteBanCandidate } from '../bans/read.ts';
import { siteBanAs } from '../bans/service.ts';
import { siteBans } from '../bans/tables.ts';
import { authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { mediaOverview } from '../mediascan/overview.ts';
import { listPages, readDraft, unresolvedTokens } from '../pages/read.ts';
import { listPeers } from '../peers/read.ts';
import { listInvites } from '../registration/invites.ts';
import { adminRegistrationOverview } from '../registration/settings.ts';
import { settingsOverview } from '../settings/overview.ts';
import { truncateAll } from '../testing/db.ts';
import { admin, seedAdmin } from '../testing/seed-az.ts';
import { localUser, seedActor, seedInstance } from '../testing/seed.ts';
import { adminReader } from './admin-read.ts';

beforeEach(truncateAll);

/** Every read only an admin page makes, as the viewer would call it. */
const reads = {
  listSiteBans: (viewer: ActingPrincipal | null) => listSiteBans(viewer),
  siteBanCandidate: (viewer: ActingPrincipal | null) => siteBanCandidate(viewer, 'mira'),
  listPeers: (viewer: ActingPrincipal | null) => listPeers(viewer),
  listInvites: (viewer: ActingPrincipal | null) => listInvites(viewer),
  adminRegistrationOverview: (viewer: ActingPrincipal | null) => adminRegistrationOverview(viewer),
  listPages: (viewer: ActingPrincipal | null) => listPages(viewer),
  readDraft: (viewer: ActingPrincipal | null) => readDraft(viewer, 'rules', 'en'),
  unresolvedTokens: (viewer: ActingPrincipal | null) => unresolvedTokens(viewer, 'rules', 'en'),
  mediaOverview: (viewer: ActingPrincipal | null) => mediaOverview(viewer),
  settingsOverview: (viewer: ActingPrincipal | null) => settingsOverview(viewer),
};

async function world() {
  const local = await seedInstance('feddit.test');
  const andrew = await seedAdmin(local, 'Andrew');
  const dana = await seedAdmin(local, 'Dana');
  await writer().update(authUser).set({ twoFactorEnabled: false }).where(eq(authUser.id, dana.userId!));
  const mira = await seedActor(local, 'Person', 'Mira');
  return { andrew, dana, mira };
}

test('an admin with two-factor stands; a member, a signed-out caller, an admin without two-factor and an unclaimed admin do not', async () => {
  const w = await world();
  expect(await adminReader(admin(w.andrew.id))).toEqual({ ok: true });
  expect(await adminReader(localUser(w.mira.id))).toEqual({ ok: false, reason: 'auth.admin_required' });
  expect(await adminReader(admin(w.mira.id))).toEqual({ ok: false, reason: 'auth.admin_required' });
  expect(await adminReader(null)).toEqual({ ok: false, reason: 'auth.required' });
  expect(await adminReader(admin(w.dana.id))).toEqual({ ok: false, reason: 'admin.two_factor_required' });
  // The session or token did not pass two-factor: the claim is 'user', so the role alone does not count.
  expect(await adminReader(localUser(w.andrew.id))).toEqual({ ok: false, reason: 'auth.admin_required' });
});

test('a site-banned admin does not stand', async () => {
  const w = await world();
  // A ban written as a remote one would arrive: the ban form protects admins.
  await writer().insert(siteBans).values({ actorId: w.andrew.id, source: 'remote' });
  expect(await adminReader(admin(w.andrew.id))).toEqual({ ok: false, reason: 'auth.site_banned' });
});

test('every admin read answers an admin and refuses a member and a signed-out caller', async () => {
  const w = await world();
  for (const [name, read] of Object.entries(reads)) {
    expect(await read(admin(w.andrew.id)), name).toMatchObject({ ok: true });
    expect(await read(localUser(w.mira.id)), name).toEqual({ ok: false, reason: 'auth.admin_required' });
    expect(await read(null), name).toEqual({ ok: false, reason: 'auth.required' });
  }
});

test('a page the instance does not have reads as nothing to fill, not an error', async () => {
  const w = await world();
  expect(await unresolvedTokens(admin(w.andrew.id), 'nope', 'en')).toEqual({ ok: true, unresolved: [] });
  expect(await readDraft(admin(w.andrew.id), 'nope', 'en')).toEqual({ ok: true, draft: null });
});

test('the ban candidate carries the counts and whether a ban is in force, or null for nobody', async () => {
  const w = await world();
  expect(await siteBanCandidate(admin(w.andrew.id), '@MIRA')).toMatchObject({
    ok: true,
    candidate: { person: { id: w.mira.id }, counts: { posts: 0, comments: 0 }, banned: false },
  });
  await siteBanAs(admin(w.andrew.id), w.mira.id, { reason: 'Spam' });
  expect(await siteBanCandidate(admin(w.andrew.id), 'mira')).toMatchObject({ ok: true, candidate: { banned: true } });
  expect(await siteBanCandidate(admin(w.andrew.id), 'nobody')).toEqual({ ok: true, candidate: null });
});
