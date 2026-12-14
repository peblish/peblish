import { createSign, createVerify } from 'node:crypto';
import type { Principal } from '@peblish/schema/authz';
import type { RefusalReason } from '@peblish/schema/refusal';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { newRsaKeyPair } from '../actor-keys.ts';
import { authorize } from '../authz/authorize.ts';
import { db } from '../db/read.ts';
import { actorKeys, actors, communityLanguages } from '../db/tables/actors.ts';
import { authSession, authUser } from '../db/tables/auth.ts';
import { siteBans } from '../bans/tables.ts';
import { communityModerators, modlog } from '../db/tables/moderation.ts';
import { writer } from '../db/write.ts';
import { sessionTwoFactor, throttles } from '../identity/tables.ts';
import { readModlog } from '../modlog/read.ts';
import { truncateAll } from '../testing/db.ts';
import { seedSetting } from '../testing/seed-a.ts';
import { grantFor, outboxEvents, seedCommunityRemoval, seedModerator } from '../testing/seed-az.ts';
import { person, remote, sampleCommunity, seedCommunityWorld, seedPerson } from '../testing/seed-f.ts';
import { seedActor } from '../testing/seed.ts';
import { Refused } from '../tx/refused.ts';
import { communityCreateAccess, createCommunity, createCommunityAs } from './create.ts';
import { MEMBER_COMMUNITY_CAP, MEMBER_CREATE_RATE, membersCanCreateCommunities } from './member-create.ts';
import { communityRules } from './tables.ts';

// The real key generator, counted, so a test can tell whether a create got as far as a key.
vi.mock('../actor-keys.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../actor-keys.ts')>();
  return { ...actual, newRsaKeyPair: vi.fn(actual.newRsaKeyPair) };
});

beforeEach(truncateAll);

/** One signing key for the tests that call createCommunity directly; generating one per test is slow. */
let testKeys: Promise<Awaited<ReturnType<typeof newRsaKeyPair>>> | undefined;
const keyPair = () => (testKeys ??= newRsaKeyPair());

/**
 * A live session of `userId`, the id web passes as `sessionId`. `passed` marks it as having
 * passed two-factor, as the sign-in challenge does (identity/session-two-factor.ts).
 */
async function sessionOf(userId: string | null, { passed = true, expiresInMs = 86_400_000 } = {}) {
  const [row] = await writer()
    .insert(authSession)
    .values({ token: crypto.randomUUID(), userId: userId!, expiresAt: new Date(Date.now() + expiresInMs) })
    .returning({ id: authSession.id });
  if (passed) await writer().insert(sessionTwoFactor).values({ sessionId: row!.id });
  return row!.id;
}

const world = async () => {
  const w = await seedCommunityWorld();
  return { ...w, admin: person(w.people.admin.id, 'admin') };
};

/** Creates a community, from the session `sessionId` when given, or fails the test with the refusal. */
async function created(principal: Principal, input: Parameters<typeof createCommunityAs>[1], sessionId?: string) {
  const result = await createCommunityAs(principal, input, sessionId);
  if (!result.ok) throw new Error(`community.create refused: ${result.reason}`);
  return result;
}

describe('community.create policy', () => {
  test('only a site admin with two-factor is allowed, and each other principal gets its exact reason', async () => {
    const { instances, people, admin } = await world();
    const elsewhere = await seedActor(instances.local, 'Group', 'elsewhere');
    await seedModerator(elsewhere, people.moderator, { role: 'owner' });
    const table: [string, Principal, string][] = [
      ['anonymous', { kind: 'anonymous' }, 'auth.required'],
      ['a local user', person(people.user.id), 'auth.admin_required'],
      ['the owner of another community', person(people.moderator.id), 'auth.admin_required'],
      ['an admin the database has without two-factor', person(people.adminWithoutTwoFactor.id, 'admin'), 'admin.two_factor_required'],
      ['a remote actor', remote(people.remoteUser.id), 'auth.admin_required'],
    ];
    for (const [who, principal, reason] of table) {
      expect(await authorize('community.create', principal, { name: 'news' }), who).toEqual({ ok: false, reason });
    }
    const allowed = await authorize('community.create', admin, { name: 'news' });
    expect(allowed).toMatchObject({ ok: true, grant: { authority: { kind: 'site-admin', actorId: people.admin.id } } });
  });

  test('names follow the other new local actors: valid, not reserved, free in any case among Groups and Persons', async () => {
    const { people, admin } = await world();
    await created(admin, { name: 'news' });
    const table: [string, string][] = [
      ['', 'name.invalid'],
      ['two words', 'name.invalid'],
      ['x'.repeat(51), 'name.invalid'],
      ['naïve', 'name.invalid'],
      ['Admin', 'name.reserved'],
      ['NEWS', 'name.taken'],
      [people.user.name.toUpperCase(), 'name.taken'],
    ];
    for (const [name, reason] of table) {
      expect(await authorize('community.create', admin, { name }), name).toEqual({ ok: false, reason });
    }
    expect(await createCommunityAs(admin, { name: 'News' })).toEqual({ ok: false, reason: 'name.taken' });
  });

  test('two creates of one name at once: one succeeds, the other is refused with name.taken', async () => {
    const { admin } = await world();
    const results = await Promise.all([createCommunityAs(admin, { name: 'race' }), createCommunityAs(admin, { name: 'RACE' })]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: 'name.taken' }]);
    expect(
      await db()
        .select({ id: actors.id })
        .from(actors)
        .where(sql`lower(${actors.name}) = 'race'`),
    ).toHaveLength(1);
  });
});

describe('community.create', () => {
  test('writes the Group with its endpoints, sidebar, languages, rules in order and the admin as owner, and emits actor.created in the same transaction', async () => {
    const { people, admin } = await world();
    const community = await created(admin, { name: 'news', ...sampleCommunity, sensitive: true });
    expect(community).toMatchObject({ name: 'news', apId: 'https://feddit.test/ap/c.news' });

    const [row] = await db().select().from(actors).where(eq(actors.id, community.id));
    expect(row).toMatchObject({
      kind: 'Group',
      local: true,
      raw: null,
      userId: null,
      name: 'news',
      displayName: 'Local news',
      apId: 'https://feddit.test/ap/c.news',
      inboxUrl: 'https://feddit.test/ap/c.news/inbox',
      outboxUrl: 'https://feddit.test/ap/c.news/outbox',
      followersUrl: 'https://feddit.test/ap/c.news/followers',
      sharedInboxUrl: 'https://feddit.test/inbox',
      featuredUrl: 'https://feddit.test/ap/c.news/featured',
      moderatorsUrl: 'https://feddit.test/ap/c.news/moderators',
      summaryMd: sampleCommunity.description,
      sensitive: true,
      nsfl: false,
      postingRestrictedToMods: false,
      postingWarning: 'Read the rules before you post.',
    });
    expect(row?.summaryHtml).toContain('<strong>matters</strong>');
    expect(row?.publishedAt).toBeInstanceOf(Date);

    const languages = await db().select({ language: communityLanguages.language }).from(communityLanguages);
    expect(languages.map((entry) => entry.language).sort()).toEqual(['de', 'en']);

    const rules = await db()
      .select()
      .from(communityRules)
      .where(eq(communityRules.communityId, community.id))
      .orderBy(communityRules.position);
    expect(rules.map(({ position, title, bodyMd }) => ({ position, title, bodyMd }))).toEqual([
      { position: 1, title: 'Be civil', bodyMd: 'No harassment, slurs or *dogpiling*.' },
      { position: 2, title: 'Stay on topic', bodyMd: null },
      { position: 3, title: 'No spam', bodyMd: null },
    ]);
    expect(rules[0]?.bodyHtml).toContain('<em>dogpiling</em>');
    expect(rules[1]?.bodyHtml).toBeNull();

    const moderators = await db().select().from(communityModerators).where(eq(communityModerators.communityId, community.id));
    expect(moderators).toMatchObject([{ moderatorId: people.admin.id, role: 'owner', source: 'local', expiresAt: null }]);
    expect(moderators[0]?.verifiedAt).toBeInstanceOf(Date);

    expect(await outboxEvents()).toEqual([{ type: 'actor.created', v: 1, actorId: community.id, kind: 'Group', local: true }]);
    const [same] = await db().execute<{ same: boolean }>(
      sql`select (select (tx_id::text::numeric % 4294967296)::text from outbox) = (select xmin::text from actors where id = ${community.id}) as same`,
    );
    expect(same?.same).toBe(true);
  });

  test('logs the creation by the admin in the modlog, in the create transaction', async () => {
    const { people, admin } = await world();
    const community = await created(admin, { name: 'news' });
    const log = await readModlog({ communityId: community.id }, { audience: 'public' });
    expect(log).toMatchObject([
      {
        action: 'community.create',
        actorId: people.admin.id,
        actorApId: people.admin.apId,
        communityId: community.id,
        communityApId: community.apId,
        targetActorId: null,
        reason: null,
        public: true,
        authority: { kind: 'site-admin', actorId: people.admin.id },
      },
    ]);
    const [same] = await db().execute<{ same: boolean }>(
      sql`select (select xmin::text from modlog where community_id = ${community.id}) = (select xmin::text from actors where id = ${community.id}) as same`,
    );
    expect(same?.same).toBe(true);
  });

  test('stores an RSA signing key under <ap_id>#main-key that signs and verifies', async () => {
    const { admin } = await world();
    const community = await created(admin, { name: 'news' });
    const [key] = await db().select().from(actorKeys).where(eq(actorKeys.actorId, community.id));
    expect(key).toMatchObject({ keyId: 'https://feddit.test/ap/c.news#main-key', algorithm: 'rsa' });
    const signature = createSign('sha256').update('(request-target): post /inbox').sign(key!.privateKeyPem!);
    expect(createVerify('sha256').update('(request-target): post /inbox').verify(key!.publicKeyPem, signature)).toBe(true);
  });

  test('a defaults-only create is open to everyone and carries no age gate', async () => {
    const { admin } = await world();
    const community = await created(admin, { name: 'plain' });
    const [row] = await db().select().from(actors).where(eq(actors.id, community.id));
    expect(row).toMatchObject({
      displayName: null,
      summaryMd: null,
      summaryHtml: null,
      sensitive: false,
      nsfl: false,
      postingRestrictedToMods: false,
      postingWarning: null,
    });
  });

  test('not safe for life implies the age gate', async () => {
    const { admin } = await world();
    const community = await created(admin, { name: 'dark', nsfl: true, sensitive: false });
    const [row] = await db().select({ sensitive: actors.sensitive, nsfl: actors.nsfl }).from(actors).where(eq(actors.id, community.id));
    expect(row).toEqual({ sensitive: true, nsfl: true });
  });

  test.each([
    ['sixteen rules', { rules: Array.from({ length: 16 }, (_, index) => ({ title: `Rule ${index}` })) }],
    ['a rule without a title', { rules: [{ title: '   ' }] }],
    ['an upper-case language', { languages: ['EN'] }],
    ['a blank display name', { displayName: '  ' }],
    ['a sidebar over 10,000 characters', { description: 'x'.repeat(10_001) }],
    ['a posting warning over 500 characters', { postingWarning: 'x'.repeat(501) }],
    // Text the database cannot store (U+0000), refused before the key is made.
    ['a title the database cannot store', { displayName: 'a\u0000b' }],
    ['a sidebar the database cannot store', { description: 'text\u0000' }],
    ['a posting warning the database cannot store', { postingWarning: '\u0000' }],
    ['a rule title the database cannot store', { rules: [{ title: 'Be\u0000civil' }] }],
    ['a rule text the database cannot store', { rules: [{ title: 'Be civil', body: '\u0000' }] }],
  ])('%s is community.invalid and writes nothing', async (_, fields) => {
    const { admin } = await world();
    expect(await createCommunityAs(admin, { name: 'bad', ...fields })).toEqual({ ok: false, reason: 'community.invalid' });
    expect(await db().select({ id: actors.id }).from(actors).where(eq(actors.name, 'bad'))).toEqual([]);
    expect(await outboxEvents()).toEqual([]);
  });

  test('an admin whose two-factor went off after authorize() is refused by the recheck, with nothing written', async () => {
    const { people, admin } = await world();
    const grant = await grantFor('community.create', admin, { name: 'late' });
    await writer().update(authUser).set({ twoFactorEnabled: false }).where(eq(authUser.id, people.admin.userId!));
    const keys = await newRsaKeyPair();
    await expect(createCommunity(grant, { fields: {}, keys })).rejects.toThrowError(new Refused('community.create', 'auth.admin_required'));
    expect(await db().select({ id: actors.id }).from(actors).where(eq(actors.name, 'late'))).toEqual([]);
    expect(await db().select({ id: modlog.id }).from(modlog)).toEqual([]);
    expect(await outboxEvents()).toEqual([]);
  });
});

describe('community.create by members', () => {
  /** The community world, members allowed or not, and a member with two-factor on (Tess) on a session that passed it. */
  const members = async (allowed: boolean) => {
    const w = await world();
    if (allowed) await seedSetting('communities.member_create', true);
    const member = await seedPerson(w.instances.local, 'tess', { twoFactor: true });
    return { ...w, member, tess: person(member.id), session: await sessionOf(member.userId) };
  };

  type Row = Awaited<ReturnType<typeof seedActor>>;
  /** A community `actor` created `hoursAgo`, as createCommunity records it: the local Group, its owner and its modlog row. */
  const createdBefore = async (actor: Row, name: string, hoursAgo: number, extra: Partial<Row> = {}) => {
    const community = await seedActor({ id: actor.instanceId, domain: 'feddit.test', local: true }, 'Group', name, extra);
    await seedModerator(community, actor, { role: 'owner' });
    await writer()
      .insert(modlog)
      .values({
        id: crypto.randomUUID(),
        action: 'community.create',
        actorId: actor.id,
        actorApId: actor.apId,
        communityId: community.id,
        communityApId: community.apId,
        authority: { kind: 'local-role', actorId: actor.id, role: 'user', communityId: null },
        createdAt: new Date(Date.now() - hoursAgo * 3_600_000),
      });
    return community;
  };
  /** Created long enough ago that the rate window has passed. */
  const old = MEMBER_CREATE_RATE.hours + 1;

  test('the gate, by who asks and whether the setting is on', async () => {
    const off = await members(false);
    const withoutTwoFactor = await seedPerson(off.instances.local, 'uma');
    const unverified = await seedPerson(off.instances.local, 'vic', { twoFactor: true, emailVerified: false });
    const table: [string, Principal, string | undefined, string, string][] = [
      ['a visitor', { kind: 'anonymous' }, undefined, 'auth.required', 'auth.required'],
      [
        'a member without two-factor',
        person(withoutTwoFactor.id),
        await sessionOf(withoutTwoFactor.userId, { passed: false }),
        'auth.admin_required',
        'auth.two_factor_required',
      ],
      ['a member with two-factor', off.tess, off.session, 'auth.admin_required', 'ok'],
      [
        'a member whose email is unverified',
        person(unverified.id),
        await sessionOf(unverified.userId),
        'auth.admin_required',
        'auth.email_unverified',
      ],
      ['a remote actor', remote(off.people.remoteUser.id), undefined, 'auth.admin_required', 'auth.admin_required'],
    ];
    const decide = async (principal: Principal, sessionId: string | undefined) => {
      const decision = await authorize('community.create', principal, { name: 'news', sessionId });
      return decision.ok ? 'ok' : decision.reason;
    };
    for (const [who, principal, sessionId, whenOff] of table)
      expect(await decide(principal, sessionId), `${who}, setting off`).toBe(whenOff);
    await seedSetting('communities.member_create', true);
    for (const [who, principal, sessionId, , whenOn] of table) {
      expect(await decide(principal, sessionId), `${who}, setting on`).toBe(whenOn);
      const access = await communityCreateAccess(principal, sessionId);
      expect(access.ok ? 'ok' : access.reason, `${who}, /c/new`).toBe(whenOn);
    }
    expect(await authorize('community.create', off.tess, { name: 'news', sessionId: off.session })).toMatchObject({
      ok: true,
      grant: { authority: { kind: 'local-role', actorId: off.member.id, role: 'user', communityId: null } },
    });
  });

  test('a member needs a session of their own that passed two-factor, as an admin does', async () => {
    const { instances, people, member, tess, session } = await members(true);
    const refused = { ok: false, reason: 'auth.two_factor_sign_in_required' };
    const table: [string, string | undefined][] = [
      ['no session', undefined],
      ['a session that skipped two-factor', await sessionOf(member.userId, { passed: false })],
      ['an expired session that passed it', await sessionOf(member.userId, { expiresInMs: -60_000 })],
      ['another member’s session that passed it', await sessionOf(people.admin.userId)],
    ];
    for (const [which, sessionId] of table) {
      expect(await communityCreateAccess(tess, sessionId), which).toEqual(refused);
      expect(await createCommunityAs(tess, { name: 'garden' }, sessionId), which).toEqual(refused);
    }
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: true });

    // A session signed in before two-factor was turned on has no mark; signing in again with it does.
    const early = await seedPerson(instances.local, 'early');
    const before = await sessionOf(early.userId, { passed: false });
    await writer().update(authUser).set({ twoFactorEnabled: true }).where(eq(authUser.id, early.userId!));
    expect(await communityCreateAccess(person(early.id), before)).toEqual(refused);
    expect(await communityCreateAccess(person(early.id), await sessionOf(early.userId))).toEqual({ ok: true });
    expect(await db().select({ id: actors.id }).from(actors).where(eq(actors.name, 'garden'))).toEqual([]);
  });

  test('a member with two-factor creates a community they own, logged under their own authority', async () => {
    const { member, tess, session } = await members(true);
    const community = await created(tess, { name: 'garden', displayName: 'Garden' }, session);
    const moderators = await db().select().from(communityModerators).where(eq(communityModerators.communityId, community.id));
    expect(moderators).toMatchObject([{ moderatorId: member.id, role: 'owner' }]);
    const log = await readModlog({ communityId: community.id }, { audience: 'public' });
    expect(log).toMatchObject([
      {
        action: 'community.create',
        actorId: member.id,
        authority: { kind: 'local-role', actorId: member.id, role: 'user', communityId: null },
      },
    ]);
  });

  test('a suspended, a banned and a deleted member are refused', async () => {
    const { instances } = await members(true);
    const suspended = await seedPerson(instances.local, 'sam', { twoFactor: true });
    const banned = await seedPerson(instances.local, 'bo', { twoFactor: true });
    const deleted = await seedPerson(instances.local, 'del', { twoFactor: true });
    await writer()
      .insert(siteBans)
      .values({ actorId: suspended.id, source: 'local', expiresAt: new Date(Date.now() + 86_400_000) });
    await writer().insert(siteBans).values({ actorId: banned.id, source: 'local' });
    await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, deleted.id));
    const table: [string, Row, string][] = [
      ['suspended', suspended, 'auth.site_banned'],
      ['banned', banned, 'auth.site_banned'],
      ['deleted', deleted, 'auth.actor_deleted'],
    ];
    for (const [who, row, reason] of table) {
      const sessionId = await sessionOf(row.userId);
      expect(await communityCreateAccess(person(row.id), sessionId), who).toEqual({ ok: false, reason });
      expect(await createCommunityAs(person(row.id), { name: `by_${who}` }, sessionId), who).toEqual({ ok: false, reason });
    }
    // A ban that has run out no longer refuses.
    await writer()
      .update(siteBans)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(siteBans.actorId, suspended.id));
    expect(await communityCreateAccess(person(suspended.id), await sessionOf(suspended.userId))).toEqual({ ok: true });
    expect(
      await db()
        .select({ id: actors.id })
        .from(actors)
        .where(sql`${actors.name} like 'by_%'`),
    ).toEqual([]);
  });

  describe('a grant is checked again at the write', () => {
    /** What changes between the grant and the write, and the reason the write is then refused with. */
    const revocations: [string, (w: Awaited<ReturnType<typeof members>>) => PromiseLike<unknown>, RefusalReason][] = [
      ['a site ban', ({ member }) => writer().insert(siteBans).values({ actorId: member.id, source: 'local' }), 'auth.site_banned'],
      [
        'deleting the account',
        ({ member }) => writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, member.id)),
        'auth.actor_deleted',
      ],
      [
        'turning two-factor off',
        ({ member }) => writer().update(authUser).set({ twoFactorEnabled: false }).where(eq(authUser.id, member.userId!)),
        'auth.two_factor_required',
      ],
      [
        'signing the session out',
        ({ session }) => writer().delete(authSession).where(eq(authSession.id, session)),
        'auth.two_factor_sign_in_required',
      ],
      ['the setting turned off', () => seedSetting('communities.member_create', false), 'auth.admin_required'],
    ];
    test.each(revocations)('%s after the grant refuses the create, with nothing written', async (_, revoke, reason) => {
      const w = await members(true);
      const grant = await grantFor('community.create', w.tess, { name: 'late', sessionId: w.session });
      await revoke(w);
      await expect(createCommunity(grant, { fields: {}, keys: await keyPair() })).rejects.toThrowError(
        new Refused('community.create', reason),
      );
      expect(await db().select({ id: actors.id }).from(actors).where(eq(actors.name, 'late'))).toEqual([]);
      expect(await db().select({ id: modlog.id }).from(modlog)).toEqual([]);
      expect(await outboxEvents()).toEqual([]);
    });

    /**
     * Starts the create of `late` while holding the creator's turn (createCommunity's advisory
     * lock), runs `meanwhile` once the create waits before its recheck, then lets it go, and
     * returns 'created' or the error it ended with.
     */
    async function createWhileWaiting(w: Awaited<ReturnType<typeof members>>, meanwhile: () => Promise<unknown>) {
      const grant = await grantFor('community.create', w.tess, { name: 'late', sessionId: w.session });
      const keys = await keyPair();
      let outcome: Promise<unknown> | undefined;
      await writer().transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`peblish.community_create:${w.member.id}`}, 0))`);
        outcome = createCommunity(grant, { fields: {}, keys }).then(
          () => 'created',
          (error: unknown) => error,
        );
        for (let tries = 0; ; tries++) {
          const [waiting] = await db().execute<{ count: number }>(
            sql`select count(*)::int as count from pg_locks where locktype = 'advisory' and not granted`,
          );
          if (waiting?.count) break;
          if (tries > 200) throw new Error('the create never waited for its turn');
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await meanwhile();
      });
      return outcome;
    }

    test('a site ban that commits while the create waits its turn is seen by the write', async () => {
      const w = await members(true);
      const outcome = await createWhileWaiting(w, () => writer().insert(siteBans).values({ actorId: w.member.id, source: 'local' }));
      expect(outcome).toEqual(new Refused('community.create', 'auth.site_banned'));
      expect(await db().select({ id: actors.id }).from(actors).where(eq(actors.name, 'late'))).toEqual([]);
    });

    test('a session that expires while the create waits its turn is refused at the write', async () => {
      const w = await members(true);
      // The session runs out after the create's transaction began, before its recheck reads it.
      const outcome = await createWhileWaiting(w, async () => {
        await writer()
          .update(authSession)
          .set({ expiresAt: sql`clock_timestamp()` })
          .where(eq(authSession.id, w.session));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(outcome).toEqual(new Refused('community.create', 'auth.two_factor_sign_in_required'));
      expect(await db().select({ id: actors.id }).from(actors).where(eq(actors.name, 'late'))).toEqual([]);
      expect(await db().select({ id: modlog.id }).from(modlog)).toEqual([]);
    });
  });

  test('a member may have created up to the cap of live communities; deleted and removed ones free a place, handed-over ones do not', async () => {
    const { member, tess, session, people } = await members(true);
    const made = [];
    for (let index = 0; index < MEMBER_COMMUNITY_CAP - 1; index++) made.push(await createdBefore(member, `old${index}`, old));
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: true });
    made.push(await createdBefore(member, 'third', old));
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: false, reason: 'community.create_limit' });
    expect(await createCommunityAs(tess, { name: 'fourth' }, session)).toEqual({ ok: false, reason: 'community.create_limit' });

    // Handing a community to another owner and leaving it keeps it counted against its creator.
    await seedModerator(made[0]!, people.other, { role: 'owner' });
    await writer()
      .delete(communityModerators)
      .where(and(eq(communityModerators.communityId, made[0]!.id), eq(communityModerators.moderatorId, member.id)));
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: false, reason: 'community.create_limit' });

    await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, made[1]!.id));
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: true });
    await created(tess, { name: 'fourth' }, session);
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: false, reason: 'community.create_limit' });
    await seedCommunityRemoval(made[2]!);
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: true });
  });

  test('two creates at once one below the cap: one succeeds, the other is refused at the cap', async () => {
    const { member, tess, session } = await members(true);
    for (let index = 0; index < MEMBER_COMMUNITY_CAP - 1; index++) await createdBefore(member, `old${index}`, old);
    // Both authorized and keyed first, so the two writes start together.
    const runs = await Promise.all(
      ['left', 'right'].map(async (name) => ({
        grant: await grantFor('community.create', tess, { name, sessionId: session }),
        keys: await newRsaKeyPair(),
      })),
    );
    const results = await Promise.allSettled(runs.map(({ grant, keys }) => createCommunity(grant, { fields: {}, keys })));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))).toEqual([
      new Refused('community.create', 'community.create_limit'),
    ]);
    expect(
      await db()
        .select({ id: actors.id })
        .from(actors)
        .where(sql`${actors.name} in ('left', 'right')`),
    ).toHaveLength(1);
  });

  test('a member creates at most the rate in its window, deleted creations included', async () => {
    const { tess, session } = await members(true);
    const first = await created(tess, { name: 'one' }, session);
    await created(tess, { name: 'two' }, session);
    expect(await createCommunityAs(tess, { name: 'three' }, session)).toEqual({ ok: false, reason: 'community.rate_limited' });
    await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, first.id));
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: false, reason: 'community.rate_limited' });
  });

  test('only creations inside the rate window count towards it', async () => {
    const { member, tess, session } = await members(true);
    // Deleted, so it is not one of the live ones the cap counts.
    await createdBefore(member, 'longago', old, { deletedAt: new Date() });
    await createdBefore(member, 'recent', 1);
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: true });
    await createdBefore(member, 'recent2', MEMBER_CREATE_RATE.hours - 1);
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: false, reason: 'community.rate_limited' });
  });

  describe('create attempts', () => {
    const attempts = () =>
      db().select({ key: throttles.key, count: throttles.count }).from(throttles).where(eq(throttles.scope, 'community-create'));

    test('a member spends one per submit, refused or failed writes included, and none on the page', async () => {
      const { member, tess, session, admin } = await members(true);
      await created(admin, { name: 'news' });
      expect(await communityCreateAccess(tess, session)).toEqual({ ok: true });
      expect(await attempts()).toEqual([]);
      expect(await createCommunityAs(tess, { name: 'news' }, session)).toEqual({ ok: false, reason: 'name.taken' });
      expect(await createCommunityAs(tess, { name: 'bad', displayName: '  ' }, session)).toEqual({
        ok: false,
        reason: 'community.invalid',
      });
      expect(await createCommunityAs(tess, { name: 'garden' })).toEqual({ ok: false, reason: 'auth.two_factor_sign_in_required' });
      expect(await attempts()).toEqual([{ key: `id:${member.id}`, count: 3 }]);
      // Two creates of one free name at once: one write is refused after its key, and both count.
      const results = await Promise.all([
        createCommunityAs(tess, { name: 'race' }, session),
        createCommunityAs(tess, { name: 'RACE' }, session),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: 'name.taken' }]);
      expect(await attempts()).toEqual([{ key: `id:${member.id}`, count: 5 }]);
    });

    test('a member out of attempts is refused before any key is made, with nothing written, and the page still opens', async () => {
      const { member, tess, session } = await members(true);
      await writer()
        .insert(throttles)
        .values({ scope: 'community-create', key: `id:${member.id}`, windowStart: new Date(), count: 10 });
      const keysMade = vi.mocked(newRsaKeyPair);
      keysMade.mockClear();
      expect(await createCommunityAs(tess, { name: 'garden' }, session)).toEqual({ ok: false, reason: 'community.attempts_limited' });
      // A claim of admin the database does not back spends no attempt and is refused before a key too.
      expect(await createCommunityAs(person(member.id, 'admin'), { name: 'garden' }, session)).toEqual({
        ok: false,
        reason: 'auth.admin_required',
      });
      expect(keysMade).not.toHaveBeenCalled();
      expect(await db().select({ id: actors.id }).from(actors).where(eq(actors.name, 'garden'))).toEqual([]);
      expect(await outboxEvents()).toEqual([]);
      expect(await communityCreateAccess(tess, session)).toEqual({ ok: true });
      // The window ends after an hour.
      await writer()
        .update(throttles)
        .set({ windowStart: new Date(Date.now() - 3_601_000) })
        .where(eq(throttles.scope, 'community-create'));
      await created(tess, { name: 'garden' }, session);
      expect(keysMade).toHaveBeenCalledOnce();
    });

    test('a site admin spends none', async () => {
      const { admin } = await members(true);
      await created(admin, { name: 'news' });
      expect(await attempts()).toEqual([]);
    });
  });

  test('a site admin is neither capped nor rate limited, whatever the setting', async () => {
    const { people, admin } = await members(false);
    for (let index = 0; index < MEMBER_COMMUNITY_CAP + 2; index++) await createdBefore(people.admin, `old${index}`, 1);
    await created(admin, { name: 'more' });
    await created(admin, { name: 'evenmore' });
  });

  test('a member gets the same name rules as an admin', async () => {
    const { people, tess, session } = await members(true);
    await created(tess, { name: 'news' }, session);
    const table: [string, string][] = [
      ['two words', 'name.invalid'],
      ['Admin', 'name.reserved'],
      ['NEWS', 'name.taken'],
      [people.user.name.toUpperCase(), 'name.taken'],
    ];
    for (const [name, reason] of table)
      expect(await authorize('community.create', tess, { name, sessionId: session }), name).toEqual({ ok: false, reason });
  });

  test('turning the setting off stops new member creates only: their communities and ownership stay', async () => {
    const { tess, session } = await members(true);
    const community = await created(tess, { name: 'garden' }, session);
    await seedSetting('communities.member_create', false);
    expect(await membersCanCreateCommunities()).toBe(false);
    expect(await communityCreateAccess(tess, session)).toEqual({ ok: false, reason: 'auth.admin_required' });
    const [row] = await db().select({ deletedAt: actors.deletedAt }).from(actors).where(eq(actors.id, community.id));
    expect(row).toEqual({ deletedAt: null });
    expect(await authorize('community.update', tess, { communityId: community.id })).toMatchObject({ ok: true });
  });
});
