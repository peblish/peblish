import { createOTP } from '@better-auth/utils/otp';
import type { ActingPrincipal } from '@peblish/schema/authz';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { siteBans } from '../bans/tables.ts';
import { apiTokens } from '../identity/tables.ts';
import { takeAdminsLock } from '../identity/last-admin.ts';
import { db } from '../db/read.ts';
import { authUser } from '../db/tables/auth.ts';
import { modlog } from '../db/tables/moderation.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedTwoFactor } from '../testing/seed-a.ts';
import { drainNotices, noticesOf } from '../testing/seed-e2.ts';
import { seedActor, seedInstance } from '../testing/seed.ts';
import { adminCandidate, listAdmins } from './read.ts';
import { grantAdminAs, revokeAdminAs } from './service.ts';

// drainNotices waits for the outbox horizon (notifications/consumer.test.ts).
vi.setConfig({ testTimeout: 60_000 });

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
});

const secret = 'peblish-seed-totp-secret-0123456';
const step = () => Math.floor(Date.now() / 30_000);
/** The authenticator code of the step `offset` from now; the check takes the steps either side too, each once. */
const code = (offset = 0) => createOTP(secret).hotp(step() + offset);
async function wrongCode(): Promise<string> {
  const good = await Promise.all([-1, 0, 1].map((offset) => code(offset)));
  return ['000000', '111111', '222222', '333333'].find((c) => !good.includes(c)) ?? '444444';
}

type Person = Awaited<ReturnType<typeof seedAccount>> & { principal: ActingPrincipal };

/** A local account; `admin` makes it one; `twoFactor` (default on for an admin) turns two-factor on. */
async function person(name: string, options: { admin?: boolean; twoFactor?: boolean } = {}): Promise<Person> {
  const account = await seedAccount(name, { role: options.admin ? 'admin' : 'user' });
  if (options.twoFactor ?? options.admin) await seedTwoFactor(account.userId, secret);
  return { ...account, principal: { kind: 'local', actorId: account.actorId, siteRole: options.admin ? 'admin' : 'user' } };
}

const roleOf = async (who: { userId: string }) =>
  (await db().select({ role: authUser.role }).from(authUser).where(eq(authUser.id, who.userId)))[0]?.role;

const rows = () =>
  db()
    .select({ action: modlog.action, actorId: modlog.actorId, target: modlog.targetActorId, reason: modlog.reason, public: modlog.public })
    .from(modlog)
    .orderBy(modlog.id);

test('an admin makes a member with two-factor on an admin; a member and an admin without two-factor cannot', async () => {
  const rosa = await person('rosa', { admin: true });
  const maple = await person('maple', { twoFactor: true });
  const juniper = await person('juniper', { twoFactor: true });
  expect(await grantAdminAs(juniper.principal, maple.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'auth.admin_required',
  });
  const noTwoFactor = await person('pine', { admin: true, twoFactor: false });
  expect(await grantAdminAs(noTwoFactor.principal, maple.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.two_factor_required',
  });
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: await code(), reason: null })).toMatchObject({ ok: true });
  expect(await roleOf(maple)).toBe('admin');
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: await code(1), reason: null })).toEqual({
    ok: false,
    reason: 'admin.already',
  });
});

test('only a local person with two-factor on and no site ban can be made an admin', async () => {
  const rosa = await person('rosa', { admin: true });
  const peer = await seedInstance('peer.test', false);
  const far = await seedActor(peer, 'Person', 'far');
  expect(await grantAdminAs(rosa.principal, far.id, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.not_local',
  });
  const marten = await person('marten');
  expect(await grantAdminAs(rosa.principal, marten.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.target_two_factor_off',
  });
  const banned = await person('banned', { twoFactor: true });
  await writer().insert(siteBans).values({ actorId: banned.actorId, source: 'local', bannedBy: rosa.actorId, reason: 'spam' });
  expect(await grantAdminAs(rosa.principal, banned.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'target.site_banned',
  });
  expect(await roleOf(marten)).toBe('user');
  // The form's check answers with the same refusal before anyone types a code.
  const asked = await adminCandidate(rosa.principal, '@marten');
  expect(asked).toMatchObject({ ok: true, candidate: { person: { handle: 'marten' }, refusal: 'admin.target_two_factor_off' } });
  expect(await adminCandidate(rosa.principal, '@far@peer.test')).toMatchObject({ ok: true, candidate: { refusal: 'admin.not_local' } });
  expect(await adminCandidate(rosa.principal, '@nobody')).toEqual({ ok: true, candidate: null });
  expect(await adminCandidate(marten.principal, '@rosa')).toEqual({ ok: false, reason: 'auth.admin_required' });
});

test('granting and removing each need a fresh authenticator code: missing, wrong or used codes change nothing', async () => {
  const rosa = await person('rosa', { admin: true });
  const maple = await person('maple', { twoFactor: true });
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: undefined, reason: null })).toEqual({
    ok: false,
    reason: 'admin.code_invalid',
  });
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: await wrongCode(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.code_invalid',
  });
  // A recovery code is not an authenticator code.
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: 'seed0-backup', reason: null })).toEqual({
    ok: false,
    reason: 'admin.code_invalid',
  });
  expect(await roleOf(maple)).toBe('user');
  expect(await rows()).toEqual([]);
  const good = await code();
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: good, reason: null })).toMatchObject({ ok: true });
  const mapleAdmin = { ...maple.principal, siteRole: 'admin' as const };
  expect(await revokeAdminAs(rosa.principal, maple.actorId, { code: good, reason: null })).toEqual({
    ok: false,
    reason: 'admin.code_invalid',
  });
  expect(await revokeAdminAs(rosa.principal, maple.actorId, { code: '', reason: null })).toEqual({
    ok: false,
    reason: 'admin.code_invalid',
  });
  expect(await roleOf(maple)).toBe('admin');
  expect(await revokeAdminAs(rosa.principal, maple.actorId, { code: await code(1), reason: 'Handing over' })).toMatchObject({ ok: true });
  expect(await roleOf(maple)).toBe('user');
  // Removed, their admin principal is refused at once.
  expect(await grantAdminAs(mapleAdmin, rosa.actorId, { code: await code(-1), reason: null })).toEqual({
    ok: false,
    reason: 'auth.admin_required',
  });
});

test('a removal or step-down that would leave no usable admin is refused; with another usable admin it goes through', async () => {
  const rosa = await person('rosa', { admin: true });
  // An admin with two-factor off cannot use the admin pages, so does not count.
  const idle = await person('idle', { admin: true, twoFactor: false });
  const member = await person('member', { twoFactor: true });
  expect(await revokeAdminAs(rosa.principal, rosa.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.last',
  });
  expect(await revokeAdminAs(rosa.principal, member.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.not_admin',
  });
  expect((await listAdmins(rosa.principal)).ok && (await listAdmins(rosa.principal))).toMatchObject({
    admins: [
      { person: { handle: 'rosa' }, twoFactor: true, last: true },
      { person: { handle: 'idle' }, twoFactor: false, last: false },
    ],
  });
  // Removing someone else always leaves the acting admin.
  expect(await revokeAdminAs(rosa.principal, idle.actorId, { code: await code(), reason: null })).toMatchObject({ ok: true });
  expect(await roleOf(rosa)).toBe('admin');

  const juniper = await person('juniper', { admin: true });
  expect(await revokeAdminAs(rosa.principal, rosa.actorId, { code: await code(1), reason: 'Back in spring.' })).toMatchObject({ ok: true });
  expect(await roleOf(rosa)).toBe('user');
  const juniperRows = await listAdmins(juniper.principal);
  expect(juniperRows.ok && juniperRows.admins.map((row) => [row.person.handle, row.last])).toEqual([['juniper', true]]);
  expect(await revokeAdminAs(juniper.principal, juniper.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.last',
  });
  // A banned admin is no usable admin either.
  await writer().update(authUser).set({ role: 'admin' }).where(eq(authUser.id, rosa.userId));
  await writer().insert(siteBans).values({ actorId: rosa.actorId, source: 'local', bannedBy: juniper.actorId, reason: 'test' });
  expect(await revokeAdminAs(juniper.principal, juniper.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.last',
  });
});

test('two admins stepping down at once leave one of them', async () => {
  const rosa = await person('rosa', { admin: true });
  const juniper = await person('juniper', { admin: true });
  const both = await Promise.all([
    revokeAdminAs(rosa.principal, rosa.actorId, { code: await code(), reason: null }),
    revokeAdminAs(juniper.principal, juniper.actorId, { code: await code(), reason: null }),
  ]);
  expect(both.filter((done) => done.ok)).toHaveLength(1);
  expect(both.find((done) => !done.ok)).toEqual({ ok: false, reason: 'admin.last' });
  expect([await roleOf(rosa), await roleOf(juniper)].sort()).toEqual(['admin', 'user']);
});

test('each change writes a public modlog row and tells the person, but not one who stepped down', async () => {
  const rosa = await person('rosa', { admin: true });
  const maple = await person('maple', { twoFactor: true });
  await grantAdminAs(rosa.principal, maple.actorId, { code: await code(), reason: null });
  const mapleAdmin = { ...maple.principal, siteRole: 'admin' as const };
  await revokeAdminAs(mapleAdmin, rosa.actorId, { code: await code(), reason: 'Asked to hand over' });
  await grantAdminAs(mapleAdmin, rosa.actorId, { code: await code(1), reason: null });
  await revokeAdminAs(rosa.principal, rosa.actorId, { code: await code(1), reason: 'Back in spring.' });
  expect(await rows()).toEqual([
    { action: 'admin.grant', actorId: rosa.actorId, target: maple.actorId, reason: null, public: true },
    { action: 'admin.revoke', actorId: maple.actorId, target: rosa.actorId, reason: 'Asked to hand over', public: true },
    { action: 'admin.grant', actorId: maple.actorId, target: rosa.actorId, reason: null, public: true },
    { action: 'admin.revoke', actorId: rosa.actorId, target: rosa.actorId, reason: 'Back in spring.', public: true },
  ]);
  await drainNotices();
  expect((await noticesOf(maple.actorId)).map((row) => [row.kind, row.actorId])).toEqual([['admin_grant', rosa.actorId]]);
  expect((await noticesOf(rosa.actorId)).map((row) => [row.kind, row.actorId])).toEqual([
    ['admin_revoke', maple.actorId],
    ['admin_grant', maple.actorId],
  ]);
  // The list says who made each admin and when.
  const listed = await listAdmins(mapleAdmin);
  expect(listed.ok && listed.admins.map((row) => [row.person.handle, row.granted?.by?.handle ?? null])).toEqual([['maple', 'rosa']]);
});

test('giving or taking the admin role revokes the account’s elevated API tokens for good; plain ones stay', async () => {
  const rosa = await person('rosa', { admin: true });
  const maple = await person('maple', { twoFactor: true });
  const token = async (who: Person, name: string, scopes: string[], elevated = true) => {
    await writer()
      .insert(apiTokens)
      .values({
        userId: who.userId,
        actorId: who.actorId,
        name,
        tokenHash: `hash-${who.name}-${name}`,
        tail: 'abcd',
        scopes,
        elevated,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
  };
  const live = async (who: Person) =>
    (await db().select({ name: apiTokens.name, revokedAt: apiTokens.revokedAt }).from(apiTokens).where(eq(apiTokens.userId, who.userId)))
      .filter((row) => row.revokedAt === null)
      .map((row) => row.name)
      .sort();
  // Made before they were an admin: an elevated mod:write token would act as staff once they are one.
  await token(maple, 'before', ['read', 'mod:write']);
  await token(maple, 'plain', ['read', 'write'], false);
  await token(rosa, 'rosa', ['admin:read']);
  // A wrong code changes nothing, tokens included.
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: await wrongCode(), reason: null })).toMatchObject({ ok: false });
  expect(await live(maple)).toEqual(['before', 'plain']);
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: await code(), reason: null })).toMatchObject({ ok: true });
  expect(await live(maple)).toEqual(['plain']);

  // Removed: every elevated token goes, admin:* or not, and a later grant revives none.
  await token(maple, 'admin', ['read', 'admin:reports']);
  await token(maple, 'mod', ['mod:write']);
  expect(await revokeAdminAs(rosa.principal, maple.actorId, { code: await code(1), reason: null })).toMatchObject({ ok: true });
  expect(await live(maple)).toEqual(['plain']);
  expect(await live(rosa)).toEqual(['rosa']);
  const revoked = await db()
    .select({ name: apiTokens.name, revokedAt: apiTokens.revokedAt })
    .from(apiTokens)
    .where(eq(apiTokens.userId, maple.userId));
  expect(
    revoked
      .filter((row) => row.revokedAt !== null)
      .map((row) => row.name)
      .sort(),
  ).toEqual(['admin', 'before', 'mod']);

  // Stepping down revokes them too: a token made since, by the admin who then steps down.
  const juniper = await person('juniper', { admin: true });
  await token(juniper, 'fresh', ['admin:read']);
  const asJuniper = juniper.principal;
  expect(await revokeAdminAs(asJuniper, juniper.actorId, { code: await code(), reason: null })).toMatchObject({ ok: true });
  expect(await live(juniper)).toEqual([]);
  expect(await live(rosa)).toEqual(['rosa']);
});

test('only someone with a verified email can be made an admin', async () => {
  const rosa = await person('rosa', { admin: true });
  const account = await seedAccount('unproven', { emailVerified: false });
  await seedTwoFactor(account.userId, secret);
  expect(await grantAdminAs(rosa.principal, account.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.target_email_unverified',
  });
  expect(await adminCandidate(rosa.principal, '@unproven')).toMatchObject({
    ok: true,
    candidate: { refusal: 'admin.target_email_unverified' },
  });
  expect(await roleOf(account)).toBe('user');
});

test('behind a holder of the admins lock past its wait, a change is refused as busy and writes nothing', async () => {
  const rosa = await person('rosa', { admin: true });
  const maple = await person('maple', { twoFactor: true });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let taken = () => {};
  const locked = new Promise<void>((resolve) => (taken = resolve));
  const holder = writer().transaction(async (t) => {
    await takeAdminsLock(t);
    taken();
    await held;
  });
  await locked;
  const started = Date.now();
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: await code(), reason: null })).toEqual({
    ok: false,
    reason: 'admin.busy',
  });
  expect(Date.now() - started).toBeLessThan(15_000);
  release();
  await holder;
  expect(await roleOf(maple)).toBe('user');
  // With the lock free, the same change goes through (the refused attempt spent no code).
  expect(await grantAdminAs(rosa.principal, maple.actorId, { code: await code(), reason: null })).toMatchObject({ ok: true });
});
