import { type } from 'arktype';

// What an API token may be used for. Scopes only narrow: core still decides what the owner
// may do on every request.

export const adminScopes = [
  'admin:read',
  'admin:reports',
  'admin:bans',
  'admin:peers',
  'admin:registration',
  'admin:settings',
  'admin:pages',
  'admin:media',
  'admin:pins',
] as const;

export const modScopes = ['mod:read', 'mod:write'] as const;

export const apiScopes = [
  'read',
  'account:read',
  'account:write',
  'posts:write',
  'comments:write',
  'votes:write',
  'reports:write',
  'media:write',
  'communities:write',
  ...modScopes,
  ...adminScopes,
] as const;

export const ApiScope = type.enumerated(...apiScopes);
export type ApiScope = typeof ApiScope.infer;

/**
 * The scopes a token may be given: exactly those some operation requires (a test in web's api/
 * holds the two lists together). A scope joins when its first operation does, so no token gains
 * power it was not granted for.
 */
export const offeredScopes = [
  'read',
  'account:read',
  'account:write',
  'posts:write',
  'comments:write',
  'votes:write',
  'reports:write',
  'communities:write',
  ...modScopes,
  ...adminScopes,
] as const satisfies readonly ApiScope[];
export type OfferedScope = (typeof offeredScopes)[number];
export const isOfferedScope = (scope: string): scope is OfferedScope => (offeredScopes as readonly string[]).includes(scope);

export const isAdminScope = (scope: ApiScope) => (adminScopes as readonly string[]).includes(scope);
/** A scope that shortens the longest expiry to 90 days. */
export const isStaffScope = (scope: ApiScope) => isAdminScope(scope) || (modScopes as readonly string[]).includes(scope);

/** Token lifetimes in days. */
export const tokenDays = { default: 90, max: 365, staffMax: 90 } as const;
/** Live (unrevoked, unexpired) tokens one account may hold. */
export const tokenLimit = 20;
/** Longest token name, in characters after trimming. */
export const tokenNameMax = 80;
