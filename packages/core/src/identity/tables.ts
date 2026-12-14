import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, id } from '../db/columns.ts';
import { actors } from '../db/tables/actors.ts';
import { authSession, authUser } from '../db/tables/auth.ts';

/**
 * The 16+ declaration (decision 2026-11-08): the row is the fact that the person declared it,
 * declared_at is when. Sign-up computes the age from a date of birth it never stores; an
 * account without a row (an imported one, say) has not declared, so NSFW stays hidden.
 */
export const ageDeclarations = pgTable('age_declarations', {
  actorId: uuid('actor_id')
    .primaryKey()
    .references(() => actors.id),
  declaredAt: at('declared_at').notNull().defaultNow(),
});

/**
 * The newest TOTP time step (Unix time / 30 s) each user got past two-factor with. A code is
 * accepted only for a later step, so a code seen once (shoulder-surfed, phished) cannot open
 * a second session through a new sign-in (identity/totp-replay.ts).
 */
export const totpSteps = pgTable('totp_steps', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => authUser.id, { onDelete: 'cascade' }),
  step: bigint('step', { mode: 'number' }).notNull(),
});

/**
 * The sessions that passed two-factor themselves: created by the sign-in challenge (a TOTP or
 * recovery code) or by confirming a TOTP setup, or carried to a session that replaced one of
 * them (a password change). Admin authority needs the session's row here, not only the
 * account's two-factor setting, so a session signed in with the password alone never gains it
 * (identity/session-two-factor.ts). Goes with its session.
 */
export const sessionTwoFactor = pgTable('session_two_factor', {
  sessionId: uuid('session_id')
    .primaryKey()
    .references(() => authSession.id, { onDelete: 'cascade' }),
  verifiedAt: at('verified_at').notNull().defaultNow(),
});

/**
 * Attempts counted per scope and key in a fixed window (identity/throttle.ts). The key is a
 * client address ('ip:203.0.113.7', an IPv6 address by its /64) or a normalised identifier
 * ('id:mira@example.test', a user id).
 */
export const throttles = pgTable(
  'throttles',
  {
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    windowStart: at('window_start').notNull(),
    count: integer('count').notNull(),
  },
  // The prune job (remote/prune.ts) deletes windows by age.
  (t) => [primaryKey({ columns: [t.scope, t.key] }), index('throttles_window').on(t.windowStart)],
);

/**
 * API tokens (identity/api-tokens.ts). Only an HMAC of the token is stored, with its last four
 * characters for display; the token itself is shown once. `elevated`: created while two-factor
 * was on, in a session that passed it, which admin scopes need; turning two-factor off revokes
 * such tokens (two-factor.ts). Goes with the account (auth_user).
 */
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => actors.id),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    tail: text('tail').notNull(),
    scopes: text('scopes').array().notNull(),
    elevated: boolean('elevated').notNull(),
    createdAt: createdAt(),
    expiresAt: at('expires_at').notNull(),
    /** Written at most once per 10 minutes. */
    lastUsedAt: at('last_used_at'),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    index('api_tokens_user').on(t.userId),
    check('api_tokens_scopes', sql`cardinality(${t.scopes}) > 0`),
    check('api_tokens_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);
