import { ApiScope, isAdminScope, isOfferedScope, isStaffScope, tokenDays, tokenLimit, tokenNameMax } from '@peblish/schema/api/scopes';
import type { ActingPrincipal } from '@peblish/schema/authz';
import type { Uuid } from '@peblish/schema/ids';
import { and, count, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { createHmac, randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { siteBanned } from '../authz/roles.ts';
import { db } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { authSession, authTwoFactor, authUser } from '../db/tables/auth.ts';
import { writer, type WriteTx } from '../db/write.ts';
import { storable } from '../storable.ts';
import { derivedKey } from './auth.ts';
import { checkCurrentCode } from './current-code.ts';
import type { Result } from './result.ts';
import { sessionPassedTwoFactor } from './second-factor.ts';
import { apiTokens } from './tables.ts';

// API tokens. A token is pblp_ + 43 base62 characters (256 random bits) + _ + 6 base62
// characters of CRC32 over what precedes them: the checksum lets a secret scanner recognise a
// leaked token offline, and a request with a mistyped or made-up token is refused before any
// database lookup. Only an HMAC under derivedKey('api-tokens') is stored. principalFromToken is
// the only place a token becomes a principal.

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const PREFIX = 'pblp_';
const SHAPE = /^pblp_[0-9A-Za-z]{43}_[0-9A-Za-z]{6}$/;
const day = 24 * 60 * 60 * 1000;
/** How stale last_used_at may get before a request writes it again. */
const lastUsedEvery = 10 * 60 * 1000;
/** How long a revoked or expired token stays listed before a later create deletes it. */
const keptDead = 30 * day;

function base62(value: bigint, width: number): string {
  let out = '';
  for (let rest = value; rest > 0n; rest /= 62n) out = ALPHABET[Number(rest % 62n)] + out;
  return out.padStart(width, '0');
}

const checksum = (body: string) => base62(BigInt(crc32(body)), 6);

/** A new token. 62^43 exceeds 2^256, so 43 characters hold the random bits whole. */
export function newApiToken(): string {
  const body = `${PREFIX}${base62(BigInt(`0x${randomBytes(32).toString('hex')}`), 43)}`;
  return `${body}_${checksum(body)}`;
}

/** Whether `token` has the shape and a matching checksum; needs no database. */
export function wellFormedApiToken(token: string): boolean {
  return SHAPE.test(token) && checksum(token.slice(0, -7)) === token.slice(-6);
}

export function apiTokenHash(token: string, key: Uint8Array): string {
  return createHmac('sha256', key).update(token).digest('hex');
}

const hashApiToken = async (token: string) => apiTokenHash(token, await derivedKey('api-tokens'));

/**
 * The id of the account's current two-factor: better-auth's confirmed two_factor row, which turning two-factor
 * off deletes and a new setup makes afresh (a restarted setup reuses its unconfirmed row). Its id is a uuidv7
 * (auth.ts generateId), so it carries when that two-factor's setup began.
 */
const currentTwoFactor = sql<string | null>`(select ${authTwoFactor.id} from ${authTwoFactor}
  where ${authTwoFactor.userId} = ${authUser.id} and ${authTwoFactor.verified} is not false
  order by ${authTwoFactor.id} desc limit 1)`;

/**
 * Whether a token made at `createdAt` was made under the account's current two-factor: after its setup began,
 * so after any earlier two-factor was turned off. An elevated token left over from an earlier two-factor
 * (its revoke stopped short) stays a plain user's. Not a uuidv7 id, or none: false.
 */
export function madeUnderTwoFactor(createdAt: Date, twoFactorId: string | null): boolean {
  const hex = twoFactorId?.replaceAll('-', '') ?? '';
  return hex.length === 32 && hex[12] === '7' && createdAt.getTime() > parseInt(hex.slice(0, 12), 16);
}

/** Tokens still listed: live, or revoked or expired less than keptDead ago. */
const listed = (now: Date) => {
  const cutoff = new Date(now.getTime() - keptDead);
  return and(or(isNull(apiTokens.revokedAt), gt(apiTokens.revokedAt, cutoff)), gt(apiTokens.expiresAt, cutoff));
};

export type NewApiToken = {
  userId: Uuid;
  /** The session the owner creates the token in; `elevated` is read from it, never taken from the caller. */
  sessionId: Uuid;
  name: string;
  scopes: readonly string[];
  /** Lifetime in days; tokenDays.default when left out. */
  days?: number;
  /** A current code from the owner's authenticator app, typed for this token: needed with any admin:* scope. */
  code?: string;
};

/**
 * Creates a token for a live local account with a verified email and no site ban, from one of its
 * own live sessions. An admin:* scope needs an admin owner with two-factor on, creating it in a
 * session that passed two-factor, and a current authenticator code given with the request
 * (current-code.ts), so a session alone never makes an admin-capable token. The owner's row is
 * locked while the live tokens are counted, so two creates at once cannot pass the limit; the
 * account's tokens dead for longer than keptDead are deleted then. The token is in the answer only.
 */
export async function createToken(
  input: NewApiToken,
  now = new Date(),
): Promise<Result<{ id: Uuid; token: string; expiresAt: Date; elevated: boolean }>> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > tokenNameMax || !storable.allows(name)) return { ok: false, reason: 'token.name_invalid' };
  // Only offered scopes: one no operation requires yet would give the token power when its operations arrive.
  const scopes = input.scopes.filter(isOfferedScope);
  if (scopes.length === 0 || scopes.length !== input.scopes.length || new Set(scopes).size !== scopes.length) {
    return { ok: false, reason: 'token.scopes_invalid' };
  }
  const days = input.days ?? tokenDays.default;
  const longest = scopes.some(isStaffScope) ? tokenDays.staffMax : tokenDays.max;
  if (!Number.isInteger(days) || days < 1 || days > longest) return { ok: false, reason: 'token.expiry_invalid' };

  return writer().transaction(async (t) => {
    const [owner] = await t
      .select({
        actorId: actors.id,
        deletedAt: actors.deletedAt,
        emailVerified: authUser.emailVerified,
        role: authUser.role,
        twoFactorEnabled: authUser.twoFactorEnabled,
        twoFactorId: currentTwoFactor,
        siteBanned: siteBanned(actors.id),
      })
      .from(authUser)
      .innerJoin(actors, and(eq(actors.userId, authUser.id), eq(actors.local, true), eq(actors.kind, 'Person')))
      .where(eq(authUser.id, input.userId))
      .for('update', { of: authUser });
    if (!owner) return { ok: false, reason: 'auth.required' };
    if (owner.deletedAt) return { ok: false, reason: 'auth.actor_deleted' };
    if (!owner.emailVerified) return { ok: false, reason: 'auth.email_unverified' };
    if (owner.siteBanned) return { ok: false, reason: 'auth.site_banned' };
    const [session] = await t
      .select({ id: authSession.id })
      .from(authSession)
      .where(and(eq(authSession.id, input.sessionId), eq(authSession.userId, input.userId), gt(authSession.expiresAt, now)));
    if (!session) return { ok: false, reason: 'auth.required' };
    // A session keeps its two-factor mark after two-factor is turned off, so the account's own flag counts too:
    // a token made then must not become an admin's when two-factor is turned on again.
    const elevated =
      owner.twoFactorEnabled === true &&
      madeUnderTwoFactor(now, owner.twoFactorId) &&
      (await sessionPassedTwoFactor(input.sessionId, { q: t, userId: input.userId }));
    const admin = owner.role === 'admin' && owner.twoFactorEnabled === true && elevated;
    if (scopes.some(isAdminScope) && !admin) return { ok: false, reason: 'token.scope_ineligible' };
    const [live] = await t
      .select({ n: count() })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, input.userId), isNull(apiTokens.revokedAt), gt(apiTokens.expiresAt, now)));
    if ((live?.n ?? 0) >= tokenLimit) return { ok: false, reason: 'token.limit' };
    // Last before the insert, so a good code is spent only on a token that is made.
    if (scopes.some(isAdminScope)) {
      const checked = await checkCurrentCode(t, input.userId, input.code, now);
      if (checked === 'locked') return { ok: false, reason: 'token.code_locked' };
      if (checked === 'invalid') return { ok: false, reason: 'token.code_invalid' };
    }
    const cutoff = new Date(now.getTime() - keptDead);
    await t
      .delete(apiTokens)
      .where(and(eq(apiTokens.userId, input.userId), or(lte(apiTokens.revokedAt, cutoff), lte(apiTokens.expiresAt, cutoff))));

    const token = newApiToken();
    const expiresAt = new Date(now.getTime() + days * day);
    const [row] = await t
      .insert(apiTokens)
      .values({
        userId: input.userId,
        actorId: owner.actorId,
        name,
        tokenHash: await hashApiToken(token),
        tail: token.slice(-4),
        scopes,
        elevated,
        createdAt: now,
        expiresAt,
      })
      .returning({ id: apiTokens.id });
    if (!row) throw new Error('api_tokens: the insert returned no row');
    return { ok: true, id: row.id, token, expiresAt, elevated };
  });
}

export type ApiTokenView = {
  id: Uuid;
  name: string;
  /** The token's last four characters. */
  tail: string;
  scopes: ApiScope[];
  elevated: boolean;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

const knownScopes = (scopes: string[]) => scopes.filter((scope): scope is ApiScope => ApiScope.allows(scope));

/**
 * The owner's tokens: the live ones first, then those revoked or expired less than keptDead ago, so the owner
 * sees them end; newest first within each.
 */
export async function listTokens(userId: Uuid, now = new Date()): Promise<ApiTokenView[]> {
  const rows = await db()
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      tail: apiTokens.tail,
      scopes: apiTokens.scopes,
      elevated: apiTokens.elevated,
      createdAt: apiTokens.createdAt,
      expiresAt: apiTokens.expiresAt,
      lastUsedAt: apiTokens.lastUsedAt,
      revokedAt: apiTokens.revokedAt,
    })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), listed(now)))
    .orderBy(
      desc(sql`${apiTokens.revokedAt} is null and ${apiTokens.expiresAt} > ${now.toISOString()}::timestamptz`),
      desc(apiTokens.createdAt),
    );
  return rows.map((row) => ({ ...row, scopes: knownScopes(row.scopes) }));
}

/** Whether the owner has a token listTokens shows: the settings tab for tokens shows then, API on or off. */
export async function hasTokens(userId: Uuid, now = new Date()): Promise<boolean> {
  const [row] = await db()
    .select({ id: apiTokens.id })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), listed(now)))
    .limit(1);
  return row !== undefined;
}

/** Revokes one of the owner's tokens; false when it is not theirs or already revoked. */
export async function revokeToken(userId: Uuid, tokenId: Uuid): Promise<boolean> {
  const rows = await writer()
    .update(apiTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  return rows.length > 0;
}

/**
 * Revokes every live token of the account: before its password is changed or reset (two-factor.ts), so no
 * token outlives the password it was made under.
 */
export async function revokeAllTokens(userId: Uuid): Promise<number> {
  const rows = await writer()
    .update(apiTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  return rows.length;
}

/**
 * Revokes every live token of the account made in a session that passed two-factor: when two-factor is
 * turned off and before a new setup is confirmed (two-factor.ts), and when the account is made an admin or
 * stops being one (admins/mutations.ts), through `q`, the transaction that changes it. Such a token is a
 * staff principal while its owner is an admin, so none outlives a change of role. principalFromToken also
 * holds it to the two-factor it was made under (madeUnderTwoFactor), so one these miss still gains no admin power.
 */
export async function revokeElevatedTokens(userId: Uuid, q: WriteTx | ReturnType<typeof writer> = writer()): Promise<number> {
  const rows = await q
    .update(apiTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiTokens.userId, userId), eq(apiTokens.elevated, true), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  return rows.length;
}

export type TokenPrincipal = {
  principal: Extract<ActingPrincipal, { kind: 'local' }>;
  tokenId: Uuid;
  userId: Uuid;
  /** The owner's local name. */
  name: string;
  token: { name: string; scopes: ApiScope[]; expiresAt: Date };
};

/**
 * The principal a token acts as, read fresh on every call: the owner must still exist, not be
 * deleted and not be site-banned. The principal is 'admin' only when the owner's role is admin
 * with two-factor on and the token was created in a session that passed two-factor, under the
 * account's current two-factor (madeUnderTwoFactor); otherwise a plain user, whatever its scopes
 * say. A malformed token is refused without a lookup.
 */
export async function principalFromToken(token: string, now = new Date()): Promise<Result<TokenPrincipal>> {
  if (!wellFormedApiToken(token)) return { ok: false, reason: 'auth.token_invalid' };
  const [row] = await db()
    .select({
      id: apiTokens.id,
      userId: apiTokens.userId,
      actorId: apiTokens.actorId,
      tokenName: apiTokens.name,
      scopes: apiTokens.scopes,
      elevated: apiTokens.elevated,
      createdAt: apiTokens.createdAt,
      expiresAt: apiTokens.expiresAt,
      lastUsedAt: apiTokens.lastUsedAt,
      revokedAt: apiTokens.revokedAt,
      name: actors.name,
      deletedAt: actors.deletedAt,
      role: authUser.role,
      twoFactorEnabled: authUser.twoFactorEnabled,
      twoFactorId: currentTwoFactor,
      siteBanned: siteBanned(actors.id),
    })
    .from(apiTokens)
    .innerJoin(actors, eq(actors.id, apiTokens.actorId))
    .innerJoin(authUser, eq(authUser.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, await hashApiToken(token)));
  if (!row || row.revokedAt) return { ok: false, reason: 'auth.token_invalid' };
  if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'auth.token_expired' };
  if (row.deletedAt) return { ok: false, reason: 'auth.actor_deleted' };
  if (row.siteBanned) return { ok: false, reason: 'auth.site_banned' };
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= lastUsedEvery) {
    // The condition again in the update, so requests racing past the read write once.
    await writer()
      .update(apiTokens)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(apiTokens.id, row.id),
          sql`(${apiTokens.lastUsedAt} is null or ${apiTokens.lastUsedAt} <= ${new Date(now.getTime() - lastUsedEvery).toISOString()})`,
        ),
      );
  }
  const admin = row.role === 'admin' && row.twoFactorEnabled === true && row.elevated && madeUnderTwoFactor(row.createdAt, row.twoFactorId);
  return {
    ok: true,
    principal: { kind: 'local', actorId: row.actorId, siteRole: admin ? 'admin' : 'user' },
    tokenId: row.id,
    userId: row.userId,
    name: row.name,
    token: { name: row.tokenName, scopes: knownScopes(row.scopes), expiresAt: row.expiresAt },
  };
}
