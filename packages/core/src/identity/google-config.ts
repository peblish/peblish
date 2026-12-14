import type { ActingPrincipal, Principal } from '@peblish/schema/authz';
import type { RefusalReason } from '@peblish/schema/refusal';
import { type } from 'arktype';
import { google } from 'better-auth/social-providers';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { adminReader } from '../authz/admin-read.ts';
import { authorize } from '../authz/authorize.ts';
import { db, type Queryable } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authAccount } from '../db/tables/auth.ts';
import { siteSettings } from '../db/tables/site.ts';
import { writeModlog } from '../modlog/write.ts';
import { storable } from '../storable.ts';
import { defineMutation } from '../tx/mutation.ts';
import { refusedAsResult } from './result.ts';
import { derivedKey } from './auth.ts';
import { GOOGLE } from './google-links.ts';
import { localHandles } from './handles.ts';

// Where Google sign-in's client comes from. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the web
// service win when both are set; otherwise an admin's configuration from /admin/sign-in/google
// applies: one site_settings row (outside the site settings contract, so the settings page and its
// modlog never carry it) holding the client ID, the secret sealed with AES-256-GCM under
// derivedKey('google-client-secret'), and whether it is offered. One server variable without the
// other is ignored (the stored configuration applies) and the admin page names it, so a half-set
// pair never mixes with a stored half. The secret is write-only: it is unsealed only in googleSetup,
// to build the provider, and nothing returns it. Read on every call, never cached: turning Google
// off takes effect in every process at once, a trip already at Google included (finishGoogle).

/** The site_settings row. */
const ROW = 'google.sign_in';
const SEAL_PURPOSE = 'google-client-secret';
const Stored = type({ clientId: 'string', secret: 'string | null', enabled: 'boolean' });
type Stored = typeof Stored.infer;

/** A Google client ID: what Google's console hands out. */
const CLIENT_ID = /^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/;
const MAX = 200;

export type GoogleProvider = Pick<ReturnType<typeof google>, 'createAuthorizationURL' | 'validateAuthorizationCode'>;
export type GoogleSetup = { clientId: string; provider: GoogleProvider };
type Factory = (credentials: { clientId: string; clientSecret: string }) => GoogleProvider;

declare global {
  // On globalThis like the mail transport: the web build carries two copies of this module.
  var peblishGoogle: GoogleSetup | null | undefined;
  var peblishGoogleFactory: Factory | undefined;
}

/** Replaces the whole setup (tests: a stub, so no test reaches Google); undefined goes back to the configuration. */
export function useGoogleProvider(setup: GoogleSetup | null | undefined): void {
  globalThis.peblishGoogle = setup;
}

/** Replaces only better-auth's provider factory (tests: the configuration is read, the stub sees the unsealed secret). */
export function useGoogleFactory(factory: Factory | undefined): void {
  globalThis.peblishGoogleFactory = factory;
}

type ServerVariable = 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET';

/** The server pair when both are set; otherwise the one set alone, if any. */
function serverVariables(): { pair: { clientId: string; clientSecret: string } | null; lone: ServerVariable | null } {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (clientId && clientSecret) return { pair: { clientId, clientSecret }, lone: null };
  return { pair: null, lone: clientId ? 'GOOGLE_CLIENT_ID' : clientSecret ? 'GOOGLE_CLIENT_SECRET' : null };
}

async function readStored(q: Queryable = db()): Promise<Stored | null> {
  const [row] = await q.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, ROW));
  const value = row && Stored(row.value);
  return value && !(value instanceof type.errors) ? value : null;
}

const b64 = (buffer: Buffer) => buffer.toString('base64url');

/** `v1.<iv>.<ciphertext>.<tag>`, base64url; the row's key is the associated data. */
async function seal(secret: string): Promise<string> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await derivedKey(SEAL_PURPOSE), iv);
  cipher.setAAD(Buffer.from(ROW));
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', b64(iv), b64(body), b64(cipher.getAuthTag())].join('.');
}

/** The secret, or null when it cannot be read (a changed auth secret, a damaged value): Google is then off. */
async function unseal(sealed: string): Promise<string | null> {
  const [version, iv, body, tag] = sealed.split('.');
  if (version !== 'v1' || !iv || !body || !tag) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', await derivedKey(SEAL_PURPOSE), Buffer.from(iv, 'base64url'), {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(ROW));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

const build = (credentials: { clientId: string; clientSecret: string }): GoogleSetup => ({
  clientId: credentials.clientId,
  provider: (globalThis.peblishGoogleFactory ?? google)(credentials),
});

/** Google's client as the instance offers it now, or null when Google is off. The only place the stored secret is unsealed. */
export async function googleSetup(): Promise<GoogleSetup | null> {
  if (globalThis.peblishGoogle !== undefined) return globalThis.peblishGoogle;
  const { pair } = serverVariables();
  if (pair) return build(pair);
  const stored = await readStored();
  if (!stored?.enabled || !stored.clientId || !stored.secret) return null;
  const clientSecret = await unseal(stored.secret);
  return clientSecret === null ? null : build({ clientId: stored.clientId, clientSecret });
}

/** Whether the instance offers Google: the pages show its button only then, and /auth/google starts only then. */
export const googleEnabled = async () => (await googleSetup()) !== null;

/** Google's return, under the instance origin: the redirect URI to register with Google. */
export const googleReturnPath = '/auth/google/return';

/** Members with Google linked, and how many of them have no password (the ones who sign in by email code once Google is gone). */
async function googleCounts(q: Queryable): Promise<{ linked: number; withoutPassword: number }> {
  const [row] = await q
    .select({
      linked: sql<number>`count(distinct ${authAccount.userId})::int`,
      withoutPassword: sql<number>`count(distinct ${authAccount.userId}) filter (where not exists (
        select 1 from auth_account p where p.user_id = ${authAccount.userId} and p.provider_id = 'credential' and p.password is not null
      ))::int`,
    })
    .from(authAccount)
    .innerJoin(actors, and(eq(actors.userId, authAccount.userId), eq(actors.local, true), isNull(actors.deletedAt)))
    .where(eq(authAccount.providerId, GOOGLE));
  return { linked: row?.linked ?? 0, withoutPassword: row?.withoutPassword ?? 0 };
}

/** What /admin/sign-in and its Google page show. Never the secret: only whether one is saved. */
export type GoogleAdminView = {
  /** `server`: the two variables are set and the page is read only. */
  source: 'server' | 'stored';
  /** The server's or the stored client ID ('' when none): not a secret, Google puts it in every sign-in address. */
  clientId: string;
  secretSaved: boolean;
  /** The stored switch (true under the server). */
  enabled: boolean;
  /** Whether members are offered Google now: false for a stored secret that no longer unseals, too. */
  active: boolean;
  /** A server variable set without its partner, which is ignored. */
  lone: ServerVariable | null;
  returnUri: string;
  linked: number;
  withoutPassword: number;
};

/** The admin view of Google sign-in; for an admin with two-factor only (adminReader). */
export async function googleAdmin(
  viewer: ActingPrincipal | null,
): Promise<{ ok: true; google: GoogleAdminView } | { ok: false; reason: RefusalReason }> {
  const q = db();
  const allowed = await adminReader(viewer, q);
  if (!allowed.ok) return allowed;
  const { pair, lone } = serverVariables();
  const [stored, counts, setup, { origin }] = await Promise.all([readStored(q), googleCounts(q), googleSetup(), localHandles()]);
  return {
    ok: true,
    google: {
      source: pair ? 'server' : 'stored',
      clientId: pair?.clientId ?? stored?.clientId ?? '',
      secretSaved: pair ? true : Boolean(stored?.secret),
      enabled: pair ? true : (stored?.enabled ?? false),
      active: setup !== null,
      lone,
      returnUri: new URL(googleReturnPath, origin).href,
      ...counts,
    },
  };
}

/** What the admin's Google form sends: `secret` null or empty keeps the saved one. */
export type GoogleChange = { kind: 'save'; clientId: string; secret: string | null; enabled: boolean } | { kind: 'remove' };
/** The form fields a save refuses: a client ID that is not Google's, or no secret while turning it on. */
export type GoogleField = 'clientId' | 'secret';

type Change = { before: unknown; after: unknown };

/** The fields a save would refuse against what is stored; empty when it may be written. */
function refusedFields(change: Extract<GoogleChange, { kind: 'save' }>, stored: Stored | null): GoogleField[] {
  const fields: GoogleField[] = [];
  const { clientId, secret } = change;
  if (
    clientId.length > MAX ||
    !storable.allows(clientId) ||
    (clientId !== '' && !CLIENT_ID.test(clientId)) ||
    (change.enabled && !clientId)
  )
    fields.push('clientId');
  if ((secret !== null && (secret.length > MAX || !storable.allows(secret))) || (change.enabled && secret === null && !stored?.secret))
    fields.push('secret');
  return fields;
}

/** The change normalised: text trimmed, an empty secret kept as "keep the saved one". */
const normalised = (change: GoogleChange): GoogleChange =>
  change.kind === 'remove' ? change : { ...change, clientId: change.clientId.trim(), secret: change.secret?.trim() || null };

/**
 * Saves or removes the stored Google configuration under one lock: one row, so two admins saving
 * at once cannot mix halves. Writes nothing when the save is refused (`invalid` names the
 * fields) or changes nothing. A change writes one modlog row (settings.update, not public) whose
 * `changes` name the client ID and the switch before and after, and the secret only as
 * saved, replaced or none; and settings.google_changed.
 */
export const changeGoogle = defineMutation({
  action: 'settings.update',
  emits: ['settings.google_changed'],
  recheck: true,
  async run(t, grant, input: GoogleChange): Promise<{ invalid: GoogleField[]; changed: boolean }> {
    // The target comes from the grant: a settings.update grant for any other keys does not reach this row.
    if (grant.subject.keys.length !== 1 || grant.subject.keys[0] !== ROW)
      throw new TypeError(`changeGoogle needs a grant for ${ROW} alone`);
    await t.db.execute(sql`select pg_advisory_xact_lock(hashtext(${ROW}))`);
    const stored = await readStored(t.db);
    let next: Stored | null;
    if (input.kind === 'remove') next = null;
    else {
      const invalid = refusedFields(input, stored);
      if (invalid.length > 0) return { invalid, changed: false };
      next = {
        clientId: input.clientId,
        enabled: input.enabled,
        secret: input.secret === null ? (stored?.secret ?? null) : await seal(input.secret),
      };
    }
    const changes: Record<string, Change> = {};
    const before = { clientId: stored?.clientId ?? '', enabled: stored?.enabled ?? false, secret: stored?.secret ? 'saved' : 'none' };
    const after = {
      clientId: next?.clientId ?? '',
      enabled: next?.enabled ?? false,
      secret: !next?.secret ? 'none' : input.kind === 'save' && input.secret !== null ? (stored?.secret ? 'replaced' : 'saved') : 'saved',
    };
    if (before.clientId !== after.clientId) changes['google.client_id'] = { before: before.clientId, after: after.clientId };
    if (before.enabled !== after.enabled) changes['google.enabled'] = { before: before.enabled, after: after.enabled };
    if (before.secret !== after.secret || after.secret === 'replaced')
      changes['google.client_secret'] = { before: before.secret, after: after.secret };
    if (Object.keys(changes).length === 0) return { invalid: [], changed: false };
    if (next === null) await t.db.delete(siteSettings).where(eq(siteSettings.key, ROW));
    else
      await t.db
        .insert(siteSettings)
        .values({ key: ROW, value: next, updatedBy: grant.actorId })
        .onConflictDoUpdate({ target: siteSettings.key, set: { value: next, updatedBy: grant.actorId, updatedAt: sql`now()` } });
    const modlogId = await writeModlog(t.db, grant, { community: null, target: null, reason: null, details: { public: false, changes } });
    await t.emit({ type: 'settings.google_changed', v: 1, actorId: grant.actorId, modlogId });
    return { invalid: [], changed: true };
  },
});

/**
 * changeGoogle for web: authorize first (an admin whose session passed two-factor, as every admin
 * write), then refuse while the server variables manage Google (settings.invalid, no field).
 */
export async function changeGoogleAs(
  principal: Principal,
  change: GoogleChange,
): Promise<{ ok: true; changed: boolean } | { ok: false; reason: RefusalReason; fields: GoogleField[] }> {
  const decision = await authorize('settings.update', principal, { keys: [ROW] });
  if (!decision.ok) return { ...decision, fields: [] };
  if (serverVariables().pair) return { ok: false, reason: 'settings.invalid', fields: [] };
  const result = await refusedAsResult(() => changeGoogle(decision.grant, normalised(change)));
  if (!result.ok) return { ...result, fields: [] };
  if (result.invalid.length > 0) return { ok: false, reason: 'settings.invalid', fields: result.invalid };
  return { ok: true, changed: result.changed };
}
