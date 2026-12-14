import { listTokens } from '@peblish/core/identity/api-tokens';
import { takeFlash } from '@peblish/core/identity/flash';
import { readSetting } from '@peblish/core/settings/read';
import { tokenLimit, type ApiScope } from '@peblish/schema/api/scopes';
import { redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { pageSession } from '../../../server/auth.ts';
import { tokensPath } from './-shared.ts';

/** The flash (identity/flash.ts) that carries a new token from the POST to the list, once. */
export const createdFlash = 'api-token';
export const Created = type({ id: 'string.uuid', token: 'string' });

export type TokenCard = {
  id: string;
  name: string;
  scopes: ApiScope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  expired: boolean;
  /** When it was revoked; a revoked or expired token is listed for 30 days, after the live ones. */
  revokedAt: string | null;
};

/** Neither revoked nor expired: counts against tokenLimit and can be revoked. */
export const isLive = (token: { revokedAt: unknown; expiresAt: Date }, now: number) =>
  token.revokedAt === null && token.expiresAt.getTime() > now;

export type TokensData = {
  admin: boolean;
  /** The site setting api.enabled: off, the page says so and offers no new token. */
  api: boolean;
  tokens: TokenCard[];
  /** Live tokens (isLive), which count against tokenLimit. */
  live: number;
  /** The token just made, shown once: its id among `tokens`, and the token itself. */
  created: { id: string; token: string } | null;
};

/** The list (a server function: private, as it depends on who asks); takes the new token's flash, so it shows once. */
export const loadTokens = createServerFn({ method: 'GET' }).handler(async (): Promise<TokensData> => {
  const session = await pageSession();
  if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: tokensPath } });
  const [api, rows, flash] = await Promise.all([
    readSetting('api.enabled'),
    listTokens(session.view.userId),
    takeFlash(session.sessionId, createdFlash),
  ]);
  const now = Date.now();
  const tokens = rows.map((row): TokenCard => ({
    id: row.id,
    name: row.name,
    scopes: row.scopes,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expired: row.expiresAt.getTime() <= now,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  }));
  const created = flash === null ? null : Created(JSON.parse(flash));
  return {
    admin: session.role === 'admin',
    api,
    tokens,
    live: rows.filter((row) => isLive(row, now)).length,
    created: created instanceof type.errors || !tokens.some((token) => token.id === created?.id) ? null : created,
  };
});

/**
 * Whether this person can choose admin scopes now: 'yes' in a session that passed two-factor, else what is
 * missing; null for someone who is not an admin, who does not see them.
 */
export type AdminScopes = 'yes' | 'session' | 'two-factor-off' | null;

export type NewTokenData = { admin: boolean; api: boolean; full: boolean; adminScopes: AdminScopes };

export const loadNewToken = createServerFn({ method: 'GET' }).handler(async (): Promise<NewTokenData> => {
  const session = await pageSession();
  if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: tokensPath } });
  const [api, rows] = await Promise.all([readSetting('api.enabled'), listTokens(session.view.userId)]);
  const now = Date.now();
  const admin = session.role === 'admin';
  // The session's own role is 'admin' only with two-factor on, in a session that passed it (identity/session.ts).
  const adminScopes: AdminScopes = !admin
    ? null
    : session.view.siteRole === 'admin'
      ? 'yes'
      : session.view.twoFactorEnabled
        ? 'session'
        : 'two-factor-off';
  return { admin, api, full: rows.filter((row) => isLive(row, now)).length >= tokenLimit, adminScopes };
});
