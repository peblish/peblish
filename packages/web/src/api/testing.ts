import type { TokenPrincipal } from '@peblish/core/identity/api-tokens';
import type { ApiScope } from '@peblish/schema/api/scopes';
import { type } from 'arktype';
import { perform, type ApiOperation } from './operation.ts';

// For tests only (nothing in production imports it). callOperation runs an operation the way
// the dispatcher does after authentication (the caller narrowed to its scope, the input
// checks, refusals as problems, the success status) and fails when a success answer does not
// match the operation's response shape exactly, extra keys included.

/** A token caller; `siteRole: 'admin'` is what an elevated admin's token carries. */
export function tokenCaller(scopes: ApiScope[], siteRole: 'user' | 'admin' = 'user'): TokenPrincipal {
  return {
    principal: { kind: 'local', actorId: '019a0000-0000-7000-8000-0000000000a2', siteRole },
    tokenId: '019a0000-0000-7000-8000-0000000000c1',
    userId: '019a0000-0000-7000-8000-0000000000a1',
    name: 'mira',
    token: { name: 'script', scopes, expiresAt: new Date('2027-03-01T00:00:00.000Z') },
  };
}

type Call = {
  caller?: TokenPrincipal | null;
  params?: Record<string, string>;
  /** As the URL carries them: strings. */
  query?: Record<string, string>;
  body?: unknown;
  request?: Request;
  operations?: readonly ApiOperation[];
};

/** The status and parsed body (null on a 204); throws when a success body drifts from the declared response. */
export async function callOperation(
  operation: ApiOperation,
  call: Call = {},
): Promise<{ status: number; body: unknown; headers: Headers }> {
  const name = `${operation.method} ${operation.path}`;
  const caller = call.caller ?? null;
  // What the dispatcher checks before an operation runs.
  if (operation.scope !== 'none' && !caller) throw new Error(`${name}: a ${operation.scope} operation needs a caller`);
  if (caller && operation.scope !== 'none' && operation.scope !== 'any' && !caller.token.scopes.includes(operation.scope))
    throw new Error(`${name}: the caller's token lacks the scope ${operation.scope}`);
  const request = call.request ?? new Request(`https://feddit.test/api/v1${operation.path}`, { method: operation.method });
  const input = { params: call.params ?? {}, query: call.query ?? {}, body: call.body };
  const response = await perform(operation, input, caller, { request, operations: call.operations ?? [operation] });
  const text = await response.text();
  if (response.status === 204) {
    if (text !== '') throw new Error(`${name}: a 204 carries no body`);
    return { status: 204, body: null, headers: response.headers };
  }
  const body: unknown = JSON.parse(text);
  if (response.ok) {
    if (response.status !== operation.status) throw new Error(`${name}: answered ${response.status}, declares ${operation.status}`);
    const checked = operation.response?.onDeepUndeclaredKey('reject')(body);
    if (checked instanceof type.errors) throw new Error(`${name}: the answer does not match its response shape: ${checked.summary}`);
  }
  return { status: response.status, body, headers: response.headers };
}
