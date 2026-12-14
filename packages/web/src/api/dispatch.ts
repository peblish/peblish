import { principalFromToken, type TokenPrincipal } from '@peblish/core/identity/api-tokens';
import { addressKey } from '@peblish/core/identity/throttle';
import { errorLine } from '@peblish/core/error-line';
import { readSetting } from '@peblish/core/settings/read';
import { apiOperations } from '../registry/api-operations.gen.ts';
import { clientIp } from '../server/auth.ts';
import {
  acquireSlot,
  apiEnabled,
  bodyRead,
  budgets,
  callerShare,
  lookupPermit,
  peek,
  recordLookup,
  refund,
  seenValid,
  spend,
  type BudgetKind,
  type BudgetState,
} from './limits.ts';
import { BASE } from './openapi.ts';
import { adminAllowed, perform, type ApiOperation, type RawInput } from './operation.ts';
import { problem, type ApiCode } from './problem.ts';

// Every /api/v1 request (routes/api/$.ts). In order:
// 1. A preflight is answered at once and counted against nothing.
// 2. The api.enabled switch (limits.ts reads it at most once per few seconds).
// 3. The bearer token, looked up on every request so authority is always current. A value not
//    seen valid lately is first counted against its address (429 when that is spent, with no
//    lookup), then takes one of a few lookup permits, at most a share of them per address, or
//    is answered 503; the charge is given back when the token proves valid. A valid token counts
//    against its owner's account (every token of one account shares one budget and one share of
//    the slots), anything else against its address.
// 4. The budget (and, for a write, any method but GET and HEAD, the account's write budget too), the
//    operation and method, the scope and the admin check.
// 5. One of the caller's places (limits.ts cap.perCaller), held until the handler ends, or 503.
// 6. The body (JSON, 256 KiB at most), within a site-wide bound on reads at once (503 past it),
//    which must arrive in full within BODY_DEADLINE_MS. An answer sent once the body is opened but
//    before it is read to its end closes the connection (`leaveUnread`); so does one sent before it
//    is opened, when the body is declared over the limit or comes without a length (`closeIfUnbounded`).
// 7. Only then a handler slot, held while perform (operation.ts) runs the input checks and the
//    operation as its scope's caller. A request that will fetch from other servers (the
//    operation's `outbound`, decided from its input) takes it from a small pool of its own, so a
//    slow remote host never holds the others' slots.
// So a request that is refused, or whose body is still arriving, never holds a handler slot.
// Cookies are never read, so no request is made on a browser's ambient credentials. Every answer
// leaves through `finish`, which sets the headers each response carries. Tokens and the
// Authorization header never reach a log line or an answer.

export const BODY_LIMIT = 256 * 1024;
/** How long a request body may take to arrive in full; then it is refused 408 and abandoned. */
export const BODY_DEADLINE_MS = 5000;
/** The Retry-After of a 503 api.busy, in seconds. */
const BUSY_RETRY_SECONDS = 2;
const withBody = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** The methods that spend no write budget. */
const reads = new Set(['GET', 'HEAD']);

const cors = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'RateLimit, RateLimit-Policy, Retry-After, WWW-Authenticate',
};

const policy = (kind: BudgetKind) => `"${kind}";q=${budgets[kind].limit};w=${budgets[kind].windowSeconds}`;

/**
 * The headers every API response carries; a 429 also says when to come back (an action budget's refusal names
 * its own). An account's answer lists its request and write budgets; RateLimit reports `budget`, the one nearer
 * its limit.
 */
function finish(response: Response, budget: BudgetState): Response {
  const { headers } = response;
  headers.set('cache-control', 'private, no-store');
  headers.set('x-content-type-options', 'nosniff');
  for (const [name, value] of Object.entries(cors)) headers.set(name, value);
  headers.set('ratelimit-policy', budget.kind === 'address' ? policy('address') : `${policy('account')}, ${policy('write')}`);
  headers.set('ratelimit', `"${budget.kind}";r=${budget.remaining};t=${budget.resetSeconds}`);
  if (response.status === 429 && !headers.has('retry-after')) headers.set('retry-after', String(budget.resetSeconds));
  return response;
}

/** The client's address as the budgets key it; a misconfigured proxy setting counts everyone as one. */
function addressOf(request: Request): string {
  try {
    const ip = clientIp(request);
    return ip ? addressKey(ip) : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The bearer token, '' for an Authorization header of another kind, null without one. */
function bearerOf(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (header === null) return null;
  const match = /^Bearer[ ]+(\S+)[ ]*$/i.exec(header);
  return match?.[1] ?? '';
}

/** A path segment decoded; as sent when it is not valid percent-encoding (the input checks then refuse it). */
const decoded = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

type Route = { operation: ApiOperation; params: Record<string, string> } | { allow: string[] } | null;

const templates = new WeakMap<ApiOperation, RegExp>();
function pattern(operation: ApiOperation): RegExp {
  let compiled = templates.get(operation);
  if (!compiled) {
    const source = operation.path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, '(?<$1>[^/]+)');
    compiled = new RegExp(`^${source}$`);
    templates.set(operation, compiled);
  }
  return compiled;
}

/**
 * The operation for the path below /api/v1 and the method; or the methods the path takes; or
 * null. Where two templates match, the one with fewer parameters wins, so /posts/search is
 * not taken as /posts/{id}.
 */
function route(operations: readonly ApiOperation[], path: string, method: string): Route {
  const allow: string[] = [];
  let found: { operation: ApiOperation; groups: Record<string, string> } | undefined;
  for (const operation of operations) {
    const match = pattern(operation).exec(path);
    if (!match) continue;
    if (operation.method !== method) {
      allow.push(operation.method);
      continue;
    }
    const groups = match.groups ?? {};
    if (!found || Object.keys(groups).length < Object.keys(found.groups).length) found = { operation, groups };
  }
  if (found) {
    const params = Object.fromEntries(Object.entries(found.groups).map(([key, value]) => [key, decoded(value)]));
    return { operation: found.operation, params };
  }
  return allow.length > 0 ? { allow } : null;
}

/** `unread`: refused before the body arrived in full, so the answer must go out through `leaveUnread`. */
type Body = { ok: true; value: unknown } | { ok: false; code: ApiCode; unread?: true };

/**
 * An answer sent while an opened request body is still partly unread: the stream is let go and the connection
 * closed after the answer, so no connection is reused with part of a request body still on it. A body never
 * opened (any refusal before the read) Node discards itself, unless `closeIfUnbounded` closes the connection first.
 */
function leaveUnread(request: Request, response: Response): Response {
  // A stream already locked by the read was cancelled through its reader; this then rejects, and that is fine.
  request.body?.cancel().catch(() => {});
  response.headers.set('connection', 'close');
  return response;
}

/**
 * An answer sent before the body was opened: Node would read the rest of the body only to discard it, so for one
 * declared over the limit, or sent without a length, the connection is closed after the answer instead. It reads
 * headers only, since touching `request.body` opens the stream.
 */
function closeIfUnbounded(request: Request, response: Response): Response {
  const length = request.headers.get('content-length');
  if (length === null ? request.headers.has('transfer-encoding') : Number(length) > BODY_LIMIT) response.headers.set('connection', 'close');
  return response;
}

/** Requests whose body `serve` opened; an answer to any other goes out through `closeIfUnbounded`. */
const opening = new WeakSet<Request>();

const hasBody = (request: Request) => withBody.has(request.method) && request.body !== null;

/** The JSON body, read up to the limit whatever Content-Length claims, and only while the deadline lasts. */
async function readBody(request: Request): Promise<Body> {
  if (!withBody.has(request.method) || !request.body) return { ok: true, value: undefined };
  if (Number(request.headers.get('content-length') ?? 0) > BODY_LIMIT) return { ok: false, code: 'api.body_too_large', unread: true };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  // One deadline for the whole body, not per chunk.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), BODY_DEADLINE_MS)));
  try {
    for (;;) {
      const read = await Promise.race([reader.read(), late]);
      // Cancels are not awaited: the stream may never settle.
      if (read === 'late') {
        reader.cancel().catch(() => {});
        return { ok: false, code: 'api.body_timeout', unread: true };
      }
      if (read.done) break;
      size += read.value.byteLength;
      if (size > BODY_LIMIT) {
        reader.cancel().catch(() => {});
        return { ok: false, code: 'api.body_too_large', unread: true };
      }
      chunks.push(read.value);
    }
  } finally {
    clearTimeout(timer);
  }
  if (size === 0) return { ok: true, value: undefined };
  const kind = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (kind !== 'application/json') return { ok: false, code: 'api.unsupported_media_type' };
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) };
  } catch {
    return { ok: false, code: 'api.malformed_json' };
  }
}

const busy = () => problem('api.busy', { headers: { 'retry-after': String(BUSY_RETRY_SECONDS) } });

async function serve(request: Request, address: string, operations: readonly ApiOperation[]): Promise<Response> {
  if (!(await apiEnabled(() => readSetting('api.enabled')))) return finish(problem('api.disabled'), peek('address', address));

  const bearer = bearerOf(request);
  let caller: TokenPrincipal | null = null;
  let budget: BudgetState;
  if (bearer === null) budget = spend('address', address);
  else {
    // A value not seen valid lately is charged to its address before it costs a lookup.
    const seen = seenValid(bearer);
    const charged = seen ? null : spend('address', address);
    if (charged && !charged.allowed) return finish(problem('rate.limited'), charged);
    const permit = seen ? () => {} : lookupPermit(address);
    if (!permit) return finish(busy(), charged ?? peek('address', address));
    let found: Awaited<ReturnType<typeof principalFromToken>>;
    try {
      found = await principalFromToken(bearer);
    } finally {
      permit();
    }
    recordLookup(bearer, found.ok);
    if (found.ok) {
      if (charged) refund('address', address);
      caller = found;
      budget = spend('account', found.userId);
    } else {
      budget = charged ?? spend('address', address);
      if (budget.allowed) {
        const challenge = found.reason.startsWith('auth.token_') ? 'Bearer error="invalid_token"' : 'Bearer';
        return finish(problem(found.reason, { status: 401, headers: { 'www-authenticate': challenge } }), budget);
      }
    }
  }
  if (!budget.allowed) return finish(problem('rate.limited'), budget);
  if (caller && !reads.has(request.method)) {
    const writes = spend('write', caller.userId);
    if (!writes.allowed || writes.remaining < budget.remaining) budget = writes;
    if (!writes.allowed) return finish(problem('rate.limited'), budget);
  }

  const url = new URL(request.url);
  const path = url.pathname.slice(BASE.length) || '/';
  const matched = url.pathname.startsWith(`${BASE}/`) ? route(operations, path, request.method) : null;
  if (!matched) return finish(problem('api.not_found'), budget);
  if ('allow' in matched) return finish(problem('api.method_not_allowed', { headers: { allow: matched.allow.join(', ') } }), budget);
  const { operation, params } = matched;

  if (operation.scope !== 'none') {
    if (!caller) return finish(problem('auth.required'), budget);
    if (operation.scope !== 'any' && !caller.token.scopes.includes(operation.scope)) return finish(problem('api.scope_missing'), budget);
  }
  if (!adminAllowed(operation, caller)) return finish(problem('auth.admin_required'), budget);

  const who = caller ? `account:${caller.userId}` : `address:${address}`;
  const share = callerShare(who);
  if (!share) return finish(busy(), budget);
  try {
    const opens = hasBody(request);
    if (opens) opening.add(request);
    const reading = opens ? bodyRead() : () => {};
    if (!reading) return leaveUnread(request, finish(busy(), budget));
    let body: Body;
    try {
      body = await readBody(request);
    } finally {
      reading();
    }
    if (!body.ok) {
      const refused = finish(problem(body.code), budget);
      return body.unread ? leaveUnread(request, refused) : refused;
    }
    // A repeated query key keeps its first value.
    const query: Record<string, string> = {};
    for (const [key, value] of url.searchParams) if (!(key in query)) query[key] = value;
    const input: RawInput = { params, query, body: body.value };

    const release = await acquireSlot(operation.outbound(input) ? 'outbound' : 'main', who);
    if (!release) return finish(busy(), budget);
    try {
      return finish(await perform(operation, input, caller, { request, operations }), budget);
    } catch (error) {
      // The template, not the URL, and errorLine, which reads no message: neither can carry what the caller sent.
      console.error(`api: ${operation.method} ${operation.path} failed: ${errorLine(error)}`);
      return finish(problem('api.internal'), budget);
    } finally {
      release();
    }
  } finally {
    share();
  }
}

/** Answers one API request. `operations` is the registry; tests pass their own. */
export async function handleApi(request: Request, operations: readonly ApiOperation[] = apiOperations): Promise<Response> {
  const address = addressOf(request);
  if (request.method === 'OPTIONS') {
    const preflight = new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
        'access-control-allow-headers': 'Authorization, Content-Type',
        'access-control-max-age': '86400',
      },
    });
    return closeIfUnbounded(request, finish(preflight, peek('address', address)));
  }
  try {
    const response = await serve(request, address, operations);
    return opening.has(request) ? response : closeIfUnbounded(request, response);
  } catch (error) {
    console.error(`api: ${request.method} request failed: ${errorLine(error)}`);
    const failed = finish(problem('api.internal'), peek('address', address));
    // A read that failed part-way may leave its body unread; a body never opened gets the early answers' rule.
    return withBody.has(request.method) ? leaveUnread(request, failed) : closeIfUnbounded(request, failed);
  }
}
