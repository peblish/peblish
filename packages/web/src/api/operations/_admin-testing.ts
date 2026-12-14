import { adminScopes, type ApiScope } from '@peblish/schema/api/scopes';
import { expect } from 'vitest';
import type { ApiOperation } from '../operation.ts';
import { callOperation, tokenCaller } from '../testing.ts';

// For the admin operations' tests only (nothing in production imports it).

/** An elevated admin's token with every admin scope. */
export const adminCaller = () => tokenCaller([...adminScopes], 'admin');

/** A token whose owner is no admin (or no longer one), or that is not elevated: refused before the operation runs. */
export const memberCaller = () => tokenCaller([...adminScopes], 'user');

/** The answer core gives a caller who is not an admin with two-factor, as core's admin reads and writes do. */
export const refusedUnlessAdmin =
  <T extends object>(value: T) =>
  async (principal: { siteRole: string } | null) =>
    principal?.siteRole === 'admin' ? { ok: true as const, ...value } : { ok: false as const, reason: 'auth.admin_required' as const };

/**
 * Reads need admin:read; each write needs `scope`, which admin:read alone, or another area's
 * write scope, does not carry (the dispatcher refuses it before the operation runs).
 */
export async function expectScopes(reads: readonly ApiOperation[], writes: readonly ApiOperation[], scope: ApiScope) {
  for (const read of reads) expect(read.scope, `${read.method} ${read.path}`).toBe('admin:read');
  const other = scope === 'admin:bans' ? 'admin:peers' : 'admin:bans';
  for (const write of writes) {
    const name = `${write.method} ${write.path}`;
    expect(write.scope, name).toBe(scope);
    await expect(callOperation(write, { caller: tokenCaller(['admin:read'], 'admin') }), name).rejects.toThrow(/lacks the scope/);
    await expect(callOperation(write, { caller: tokenCaller([other], 'admin') }), name).rejects.toThrow(/lacks the scope/);
  }
}

/** A refusal answered as a problem with this code and status. */
export const refusal = (code: string, status: number) => ({ status, body: expect.objectContaining({ code, status }) });

export const host = 'feddit.test';
export const localHandlesStub = async () => ({
  origin: `https://${host}`,
  host,
  handle: (name: string) => ({ name, handle: `${name}@${host}` }),
});
