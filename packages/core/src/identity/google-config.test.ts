import type { ActingPrincipal } from '@peblish/schema/authz';
import { type } from 'arktype';
import { desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { db } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authAccount } from '../db/tables/auth.ts';
import { modlog } from '../db/tables/moderation.ts';
import { siteSettings } from '../db/tables/site.ts';
import { writer } from '../db/write.ts';
import { cookieJar } from '../testing/cookie-jar.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedGoogleLinked, seedLocalInstance, seedTwoFactor } from '../testing/seed-a.ts';
import { changeGoogleAs, googleAdmin, googleEnabled, googleSetup, useGoogleFactory, type GoogleProvider } from './google-config.ts';
import { finishGoogle, startGoogle } from './google.ts';

// The admin's Google configuration (google-config.ts): sealed storage, precedence of the server
// variables, the form's checks, the counts, who may change it, and that off means off for a trip
// already under way. Google is a stub: the factory records the credentials it is built with.

const clientId = '123-abc.apps.googleusercontent.com';
const secret = 'GOCSPX-test-only-secret-0001';
const ip = '203.0.113.8';
let built: { clientId: string; clientSecret: string }[];

const stub: GoogleProvider = {
  async createAuthorizationURL({ state }) {
    return new URL(`https://accounts.google.test/auth?state=${state}`);
  },
  async validateAuthorizationCode() {
    throw new Error('not reached');
  },
};

let admin: ActingPrincipal;
beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
  built = [];
  useGoogleFactory((credentials) => {
    built.push(credentials);
    return stub;
  });
  vi.stubEnv('GOOGLE_CLIENT_ID', '');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
  const rosa = await seedAccount('rosa', { role: 'admin' });
  await seedTwoFactor(rosa.userId);
  admin = { kind: 'local', actorId: rosa.actorId, siteRole: 'admin' };
});
afterEach(() => {
  useGoogleFactory(undefined);
  vi.unstubAllEnvs();
});

const save = (change: { clientId?: string; secret?: string | null; enabled?: boolean } = {}) =>
  changeGoogleAs(admin, { kind: 'save', clientId, secret, enabled: true, ...change });
const storedRow = async () => (await db().select().from(siteSettings).where(eq(siteSettings.key, 'google.sign_in')))[0];
/** The sealed secret as stored. */
const sealedSecret = async () => type({ secret: 'string' }).assert((await storedRow())?.value).secret;
const view = async () => {
  const result = await googleAdmin(admin);
  if (!result.ok) throw new Error(result.reason);
  return result.google;
};
const lastChanges = async () =>
  (await db().select({ details: modlog.details, public: modlog.public }).from(modlog).orderBy(desc(modlog.createdAt)).limit(1))[0];

test('the secret is sealed at rest and unsealed only to build the provider; a damaged one turns Google off', async () => {
  expect(await save()).toEqual({ ok: true, changed: true });
  const row = await storedRow();
  const stored = JSON.stringify(row?.value);
  expect(stored).not.toContain(secret);
  expect(row?.value).toMatchObject({ clientId, enabled: true, secret: expect.stringMatching(/^v1\./) });
  expect(await googleEnabled()).toBe(true);
  expect(built.at(-1)).toEqual({ clientId, clientSecret: secret });
  // Replacing seals anew: a fresh IV, so the stored value changes even for the same secret.
  await save();
  expect(JSON.stringify((await storedRow())?.value)).not.toBe(stored);

  // One character of the ciphertext changed: the tag no longer matches.
  const [version, iv, body, tag] = (await sealedSecret()).split('.');
  const damaged = [version, iv, `${body?.[0] === 'A' ? 'B' : 'A'}${body?.slice(1)}`, tag].join('.');
  await writer()
    .update(siteSettings)
    .set({ value: { clientId, enabled: true, secret: damaged } })
    .where(eq(siteSettings.key, 'google.sign_in'));
  expect(await googleSetup()).toBeNull();
  expect(await view()).toMatchObject({ enabled: true, secretSaved: true, active: false });
});

test('neither the secret nor its sealed form reaches the admin view or the modlog', async () => {
  await save();
  const sealed = await sealedSecret();
  await save({ secret: 'GOCSPX-test-only-secret-0002' });
  const shown = JSON.stringify(await view());
  const logged = JSON.stringify(await db().select({ details: modlog.details }).from(modlog));
  for (const text of [shown, logged]) {
    expect(text).not.toContain(secret);
    expect(text).not.toContain('GOCSPX-test-only-secret-0002');
    expect(text).not.toContain(sealed.split('.')[2]);
  }
  expect(await lastChanges()).toEqual({
    details: { public: false, changes: { 'google.client_secret': { before: 'saved', after: 'replaced' } } },
    public: false,
  });
});

describe('precedence', () => {
  test('both server variables win: the view is the server, the stored configuration is ignored, and saving is refused', async () => {
    await save({ enabled: false });
    vi.stubEnv('GOOGLE_CLIENT_ID', '999-server.apps.googleusercontent.com');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'server-secret');
    expect(await view()).toMatchObject({ source: 'server', clientId: '999-server.apps.googleusercontent.com', active: true, lone: null });
    expect(JSON.stringify(await view())).not.toContain('server-secret');
    expect(built.at(-1)).toEqual({ clientId: '999-server.apps.googleusercontent.com', clientSecret: 'server-secret' });
    expect(await save()).toEqual({ ok: false, reason: 'settings.invalid', fields: [] });
    expect(await changeGoogleAs(admin, { kind: 'remove' })).toEqual({ ok: false, reason: 'settings.invalid', fields: [] });
  });

  test('one server variable alone is ignored and named; the stored configuration applies', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '999-server.apps.googleusercontent.com');
    expect(await view()).toMatchObject({ source: 'stored', clientId: '', active: false, lone: 'GOOGLE_CLIENT_ID' });
    await save();
    expect(await view()).toMatchObject({ source: 'stored', clientId, active: true, lone: 'GOOGLE_CLIENT_ID' });
    expect(built.at(-1)).toEqual({ clientId, clientSecret: secret });
  });

  test('neither: off until an admin saves it on', async () => {
    expect(await googleEnabled()).toBe(false);
    expect(await view()).toMatchObject({ source: 'stored', clientId: '', secretSaved: false, enabled: false, active: false });
  });
});

test('a client ID that is not Google’s and a missing secret while turning it on are refused together, and nothing is written', async () => {
  expect(await save({ clientId: 'feddit-login', secret: null })).toEqual({
    ok: false,
    reason: 'settings.invalid',
    fields: ['clientId', 'secret'],
  });
  expect(await save({ clientId: '', secret: null })).toEqual({ ok: false, reason: 'settings.invalid', fields: ['clientId', 'secret'] });
  expect(await save({ secret: 'x'.repeat(201) })).toEqual({ ok: false, reason: 'settings.invalid', fields: ['secret'] });
  expect(await storedRow()).toBeUndefined();
  expect(await db().select().from(modlog)).toEqual([]);
  // Saved off without a secret is fine; turning it on later keeps the saved secret when the field is left empty.
  expect(await save({ secret: null, enabled: false })).toEqual({ ok: true, changed: true });
  await save({ enabled: false });
  expect(await save({ secret: '' })).toEqual({ ok: true, changed: true });
  expect(await lastChanges()).toMatchObject({ details: { changes: { 'google.enabled': { before: false, after: true } } } });
  expect(await save({ secret: '' })).toEqual({ ok: true, changed: false });
});

test('the counts: members with Google linked, and those of them without a password', async () => {
  await seedGoogleLinked('ana');
  await seedGoogleLinked('ben');
  const cleo = await seedAccount('cleo');
  await writer().insert(authAccount).values({ userId: cleo.userId, providerId: 'google', accountId: 'google-cleo' });
  const gone = await seedGoogleLinked('dora');
  await writer().update(actors).set({ deletedAt: new Date() }).where(eq(actors.id, gone.actorId));
  expect(await view()).toMatchObject({ linked: 3, withoutPassword: 2 });
});

test('only an admin whose account has two-factor on may read or change it', async () => {
  const member = await seedAccount('sam');
  const noTwoFactor = await seedAccount('tess', { role: 'admin' });
  const cases: [ActingPrincipal, string][] = [
    [{ kind: 'local', actorId: member.actorId, siteRole: 'user' }, 'auth.admin_required'],
    [{ kind: 'local', actorId: noTwoFactor.actorId, siteRole: 'admin' }, 'admin.two_factor_required'],
  ];
  for (const [principal, reason] of cases) {
    expect(await googleAdmin(principal)).toEqual({ ok: false, reason });
    expect(await changeGoogleAs(principal, { kind: 'save', clientId, secret, enabled: true })).toEqual({ ok: false, reason, fields: [] });
  }
  expect(await googleAdmin(null)).toEqual({ ok: false, reason: 'auth.required' });
  expect(await storedRow()).toBeUndefined();
});

test('turning it off hides it and refuses a start, and a trip already at Google is refused at the return', async () => {
  await save();
  const started = await startGoogle({ intent: 'sign-in', ip });
  if (!started.ok) throw new Error(started.reason);
  const state = new URL(started.url).searchParams.get('state') ?? '';

  await save({ enabled: false, secret: null });
  expect(await googleEnabled()).toBe(false);
  expect(await startGoogle({ intent: 'sign-in', ip })).toEqual({ ok: false, reason: 'google.failed' });
  const returned = await finishGoogle({ query: { state, code: 'good' }, headers: cookieJar(started.cookies).headers(), session: null });
  expect(returned).toMatchObject({ kind: 'refused', reason: 'google.failed' });
});

test('removing deletes the configuration and logs it; linked members keep their link', async () => {
  const ana = await seedGoogleLinked('ana');
  await save();
  expect(await changeGoogleAs(admin, { kind: 'remove' })).toEqual({ ok: true, changed: true });
  expect(await storedRow()).toBeUndefined();
  expect(await googleEnabled()).toBe(false);
  expect(await lastChanges()).toEqual({
    details: {
      public: false,
      changes: {
        'google.client_id': { before: clientId, after: '' },
        'google.enabled': { before: true, after: false },
        'google.client_secret': { before: 'saved', after: 'none' },
      },
    },
    public: false,
  });
  expect(await db().select().from(authAccount).where(eq(authAccount.userId, ana.userId))).toHaveLength(1);
  expect(await changeGoogleAs(admin, { kind: 'remove' })).toEqual({ ok: true, changed: false });
});
