import type { Principal } from '@peblish/schema/authz';
import { desc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, test } from 'vitest';
import { authorize } from '../authz/authorize.ts';
import type { SubjectOf } from '../authz/policy.ts';
import { systemPrincipal } from '../authz/system.ts';
import { ensureLocalInstance } from '../db/bootstrap.ts';
import { db } from '../db/read.ts';
import { authUser } from '../db/tables/auth.ts';
import { modlog } from '../db/tables/moderation.ts';
import { siteSettings } from '../db/tables/site.ts';
import { writer } from '../db/write.ts';
import { truncateAll } from '../testing/db.ts';
import { grantFor, outboxEvents, writeCounts } from '../testing/seed-az.ts';
import { person, remote, seedCommunityWorld } from '../testing/seed-f.ts';
import { defaultBanner } from '@peblish/schema/banner';
import { Refused } from '../tx/refused.ts';
import { readSetting } from './read.ts';
import { invalidSetting, updateSettings, updateSettingsAs } from './write.ts';

beforeEach(truncateAll);

const world = async () => {
  const w = await seedCommunityWorld();
  return { ...w, admin: person(w.people.admin.id, 'admin') };
};
const stored = async (key: string) => (await db().select().from(siteSettings).where(eq(siteSettings.key, key)))[0];

describe('settings.update policy', () => {
  test('only an admin with two-factor is allowed, and each other principal gets its exact reason, before and after the write starts', async () => {
    const { people, admin } = await world();
    const table: [string, Principal, string][] = [
      ['anonymous', { kind: 'anonymous' }, 'auth.required'],
      ['a local user', person(people.user.id), 'auth.admin_required'],
      ['an admin the database has without two-factor', person(people.adminWithoutTwoFactor.id, 'admin'), 'admin.two_factor_required'],
      ['a remote actor', remote(people.remoteUser.id), 'auth.admin_required'],
    ];
    for (const [who, principal, reason] of table)
      expect(await authorize('settings.update', principal, { keys: ['site.name'] }), who).toEqual({ ok: false, reason });
    expect(await authorize('settings.update', admin, { keys: ['site.name'] })).toMatchObject({
      ok: true,
      grant: { authority: { kind: 'site-admin', actorId: people.admin.id } },
    });
  });

  test('an admin whose two-factor went off after authorize() is refused by the recheck, with nothing written', async () => {
    const { people, admin } = await world();
    const grant = await grantFor('settings.update', admin, { keys: ['site.name'] });
    await writer().update(authUser).set({ twoFactorEnabled: false }).where(eq(authUser.id, people.admin.userId!));
    await expect(updateSettings(grant, { 'site.name': 'Feddit' })).rejects.toThrowError(
      new Refused('settings.update', 'auth.admin_required'),
    );
    expect(await stored('site.name')).toBeUndefined();
    expect(await writeCounts()).toEqual({ modlog: 0, outbox: 0 });
  });
});

describe('settings.update for the system import principal (TN9)', () => {
  const off = { keys: ['delivery.enabled'], values: { 'delivery.enabled': false } };

  test('may turn the federation switch off, and the change is recorded as an admin change is: the modlog row and the event', async () => {
    await ensureLocalInstance(writer(), 'https://feddit.test');
    const importer = await systemPrincipal(db(), 'import');
    const decision = await authorize('settings.update', importer, off);
    if (!decision.ok) throw new Error(decision.reason);
    const authority = { kind: 'system', actorId: importer.actorId, job: 'import', ref: null };
    expect(decision.grant.authority).toEqual(authority);
    const result = await updateSettings(decision.grant, { 'delivery.enabled': false });
    expect(result.changed).toEqual(['delivery.enabled']);
    expect(await stored('delivery.enabled')).toMatchObject({ value: false, updatedBy: importer.actorId });
    const rows = await db().select().from(modlog);
    expect(rows).toMatchObject([
      {
        action: 'settings.update',
        actorId: importer.actorId,
        public: false,
        authority,
        details: { public: false, changes: { 'delivery.enabled': { before: true, after: false } } },
      },
    ]);
    expect(await outboxEvents()).toEqual([
      { type: 'settings.updated', v: 1, keys: ['delivery.enabled'], actorId: importer.actorId, modlogId: rows[0]!.id },
    ]);
  });

  test('may change nothing else: the switch on, no values, another key, a second key or another job are refused, and the body writes only the granted value', async () => {
    await ensureLocalInstance(writer(), 'https://feddit.test');
    const [importer, registration, scheduled] = await Promise.all(
      (['import', 'registration', 'scheduled'] as const).map((job) => systemPrincipal(db(), job)),
    );
    const table: [string, Principal, SubjectOf<'settings.update'>][] = [
      ['the switch on', importer!, { keys: ['delivery.enabled'], values: { 'delivery.enabled': true } }],
      ['no values', importer!, { keys: ['delivery.enabled'] }],
      ['another key', importer!, { keys: ['inbox.enabled'], values: { 'inbox.enabled': false } }],
      [
        'a second key',
        importer!,
        { keys: ['delivery.enabled', 'inbox.enabled'], values: { 'delivery.enabled': false, 'inbox.enabled': false } },
      ],
      ['the registration job', registration!, off],
      ['scheduled jobs', scheduled!, off],
    ];
    for (const [who, principal, subject] of table)
      expect(await authorize('settings.update', principal, subject), who).toEqual({ ok: false, reason: 'auth.admin_required' });

    const decision = await authorize('settings.update', importer!, off);
    if (!decision.ok) throw new Error(decision.reason);
    await expect(updateSettings(decision.grant, { 'delivery.enabled': true })).rejects.toThrowError(
      new Refused('settings.update', 'settings.invalid'),
    );
    expect(await stored('delivery.enabled')).toBeUndefined();
    expect(await writeCounts()).toEqual({ modlog: 0, outbox: 0 });
  });
});

describe('updateSettings', () => {
  test('a bad value, a bad key or a bad domain is settings.invalid and nothing is written, even next to a good one', async () => {
    const { admin } = await world();
    const bad: [string, Parameters<typeof updateSettingsAs>[1]][] = [
      ['a name over 40 characters', { 'site.name': 'x'.repeat(41) }],
      ['a boolean as text', { 'registration.enabled': 'yes' as never }],
      ['a negative cap', { 'registration.cap': -1 }],
      ['a fractional cap', { 'registration.cap': 2.5 }],
      ['a cap that is not a number', { 'registration.cap': Number.NaN }],
      ['a contact that is not an email', { 'contact.email': 'not an email' }],
      ['no posts an hour', { 'posting.per_hour': 0 }],
      ['more than 1000 posts an hour', { 'posting.per_hour': 1001 }],
      ['a negative wait', { 'posting.wait_minutes': -1 }],
      ['a wait over an hour', { 'posting.wait_minutes': 61 }],
      ['a trusted domain with a path', { 'modlog.trusted_instances': ['lemmy.test/x'] }],
      ['a key the contract does not have', { 'no.such_key': true } as never],
    ];
    for (const [why, patch] of bad)
      expect(await updateSettingsAs(admin, { 'site.description': 'fine', ...patch }), why).toEqual({
        ok: false,
        reason: 'settings.invalid',
      });
    expect(await db().select().from(siteSettings)).toEqual([]);
    expect(await writeCounts()).toEqual({ modlog: 0, outbox: 0 });
  });

  test('a patch that changes nothing writes nothing, not even a modlog row or an event', async () => {
    const { admin } = await world();
    expect(await updateSettingsAs(admin, { 'site.name': '', 'registration.enabled': true })).toEqual({
      ok: true,
      changed: [],
      modlogId: null,
    });
    expect(await writeCounts()).toEqual({ modlog: 0, outbox: 0 });
    await updateSettingsAs(admin, { 'site.name': 'Feddit' });
    const before = await stored('site.name');
    expect(await updateSettingsAs(admin, { 'site.name': ' Feddit ' })).toMatchObject({ ok: true, changed: [] });
    expect(await stored('site.name')).toEqual(before);
    expect(await writeCounts()).toEqual({ modlog: 1, outbox: 1 });
  });

  test('a change writes the value, one non-public modlog row with each key before and after, and the event, in one transaction', async () => {
    const { people, admin } = await world();
    const result = await updateSettingsAs(admin, {
      'site.name': 'Feddit',
      'registration.cap': 40,
      'modlog.trusted_instances': [' Lemmy.World ', 'lemmy.world', 'piefed.social'],
      'posting.enabled': true,
      'posting.per_hour': 30,
      'posting.wait_minutes': 0,
    });
    if (!result.ok) throw new Error(result.reason);
    expect(result.changed).toEqual(['modlog.trusted_instances', 'posting.wait_minutes', 'registration.cap', 'site.name']);
    expect(await readSetting('posting.wait_minutes')).toBe(0);
    expect(await readSetting('site.name')).toBe('Feddit');
    expect(await readSetting('modlog.trusted_instances')).toEqual(['lemmy.world', 'piefed.social']);
    expect(await stored('site.name')).toMatchObject({ value: 'Feddit', updatedBy: people.admin.id });
    const rows = await db().select().from(modlog);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'settings.update',
      actorId: people.admin.id,
      communityId: null,
      targetActorId: null,
      targetPostId: null,
      targetCommentId: null,
      public: false,
      authority: { kind: 'site-admin', actorId: people.admin.id },
      details: {
        public: false,
        changes: {
          'site.name': { before: '', after: 'Feddit' },
          'registration.cap': { before: 25, after: 40 },
          'posting.wait_minutes': { before: 2, after: 0 },
          'modlog.trusted_instances': { before: [], after: ['lemmy.world', 'piefed.social'] },
        },
      },
    });
    expect(await outboxEvents()).toEqual([
      { type: 'settings.updated', v: 1, keys: result.changed, actorId: people.admin.id, modlogId: rows[0]!.id },
    ]);
    const [same] = await db().execute<{ same: boolean }>(
      sql`select (select (tx_id::text::numeric % 4294967296)::text from outbox) = (select xmin::text from modlog) as same`,
    );
    expect(same?.same).toBe(true);
    const [row] = await db().execute<{ same: boolean }>(
      sql`select (select xmin::text from site_settings where key = 'site.name') = (select xmin::text from modlog) as same`,
    );
    expect(row?.same).toBe(true);
  });

  test('a changed key whose row is missing is written from its default, and the log keeps the default as before', async () => {
    const { admin } = await world();
    await updateSettingsAs(admin, { 'uploads.enabled': true });
    const [entry] = await db().select({ details: modlog.details }).from(modlog);
    expect(entry?.details).toMatchObject({ changes: { 'uploads.enabled': { before: false, after: true } } });
  });
});

test('invalidSetting names the first key a patch would be refused for', () => {
  expect(invalidSetting({ 'site.name': 'Feddit', 'registration.cap': 3 })).toBeNull();
  expect(invalidSetting({ 'contact.email': 'nope', 'registration.cap': -2 })).toBe('contact.email');
});

describe('the banner', () => {
  const banner = { ...defaultBanner, enabled: true, message: 'Reading works; posting pauses tonight.', revision: 0 };

  test('every save raises the revision under the lock, a save that repeats the last one too, and each is audited', async () => {
    const { people, admin } = await world();
    for (const expected of [1, 2]) {
      const result = await updateSettingsAs(admin, { 'site.banner': banner });
      expect(result).toMatchObject({ ok: true, changed: ['site.banner'] });
      expect(await readSetting('site.banner')).toEqual({ ...banner, revision: expected });
    }
    // Whatever revision the patch names, the server's own is raised.
    await updateSettingsAs(admin, { 'site.banner': { ...banner, revision: 40 } });
    expect((await readSetting('site.banner')).revision).toBe(3);
    const rows = await db().select().from(modlog).orderBy(modlog.createdAt);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      action: 'settings.update',
      actorId: people.admin.id,
      public: false,
      details: { public: false, changes: { 'site.banner': { before: defaultBanner, after: { ...banner, revision: 1 } } } },
    });
    expect(await writeCounts()).toEqual({ modlog: 3, outbox: 3 });
  });

  test('two publishes racing raise the revision by exactly two, and both are audited', async () => {
    const { admin } = await world();
    await updateSettingsAs(admin, { 'site.banner': banner });
    const results = await Promise.all([
      updateSettingsAs(admin, { 'site.banner': { ...banner, message: 'First of two.' } }),
      updateSettingsAs(admin, { 'site.banner': { ...banner, message: 'Second of two.' } }),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect((await readSetting('site.banner')).revision).toBe(3);
    const rows = await db().select({ details: modlog.details }).from(modlog).orderBy(modlog.createdAt);
    expect(rows).toHaveLength(3);
    for (const revision of [1, 2, 3])
      expect(rows).toContainEqual({
        details: expect.objectContaining({
          changes: { 'site.banner': expect.objectContaining({ after: expect.objectContaining({ revision }) }) },
        }),
      });
  });

  test('a publish replaces a stored banner that is unreadable, and the log says it was unreadable without its content', async () => {
    const { admin } = await world();
    for (const [malformed, revision] of [
      [{ ...banner, revision: 6, icon: 'typo', note: '<script>' }, 7],
      ['not a banner', 1],
    ] as const) {
      await writer()
        .insert(siteSettings)
        .values({ key: 'site.banner', value: malformed })
        .onConflictDoUpdate({ target: siteSettings.key, set: { value: malformed } });
      expect(await updateSettingsAs(admin, { 'site.banner': banner })).toMatchObject({ ok: true, changed: ['site.banner'] });
      // The next revision after a revision it could still read, so a browser that dismissed that one sees this one.
      expect(await readSetting('site.banner')).toEqual({ ...banner, revision });
      const [entry] = await db().select({ details: modlog.details }).from(modlog).orderBy(desc(modlog.createdAt)).limit(1);
      expect(entry?.details).toMatchObject({
        changes: { 'site.banner': { before: { unreadable: true }, after: { ...banner, revision } } },
      });
      expect(JSON.stringify(entry?.details)).not.toContain('<script>');
    }
    // A readable old banner is logged as it was, as before.
    await updateSettingsAs(admin, { 'site.banner': { ...banner, message: 'Again.' } });
    const [entry] = await db().select({ details: modlog.details }).from(modlog).orderBy(desc(modlog.createdAt)).limit(1);
    expect(entry?.details).toMatchObject({ changes: { 'site.banner': { before: { ...banner, revision: 1 } } } });
  });

  test('a width stored as an unknown preset is replaced, and logged as unreadable', async () => {
    const { admin } = await world();
    await writer().insert(siteSettings).values({ key: 'site.width', value: 'full' });
    expect(await updateSettingsAs(admin, { 'site.width': 'wide' })).toMatchObject({ ok: true, changed: ['site.width'] });
    const [entry] = await db().select({ details: modlog.details }).from(modlog);
    expect(entry?.details).toMatchObject({ changes: { 'site.width': { before: { unreadable: true }, after: 'wide' } } });
  });

  test('an outside address, a long message or an unknown tone is settings.invalid, and nothing is written', async () => {
    const { admin } = await world();
    for (const bad of [
      { ...banner, link: { label: 'Status', href: 'https://example.test/status' } },
      { ...banner, primary: { label: 'Status', href: '//example.test' } },
      { ...banner, message: 'x'.repeat(141) },
      { ...banner, tone: 'purple' },
    ])
      expect(await updateSettingsAs(admin, { 'site.banner': bad as typeof banner })).toEqual({ ok: false, reason: 'settings.invalid' });
    expect(await writeCounts()).toEqual({ modlog: 0, outbox: 0 });
  });

  test('a member who is no admin is refused', async () => {
    const { people } = await world();
    expect(await updateSettingsAs(person(people.user.id), { 'site.banner': banner, 'site.width': 'wide' })).toEqual({
      ok: false,
      reason: 'auth.admin_required',
    });
    expect(await writeCounts()).toEqual({ modlog: 0, outbox: 0 });
  });
});
