import type { TokenPrincipal } from '@peblish/core/identity/api-tokens';
import type { ApiScope } from '@peblish/schema/api/scopes';
import { type } from 'arktype';
import { beforeEach, expect, test, vi } from 'vitest';
import {
  acquireSlot,
  bodyReads,
  budgets,
  cap,
  lookups,
  maxKeys,
  outboundCap,
  peek,
  recordLookup,
  resetLimits,
  seenValid,
  spend,
} from './limits.ts';
import { defineOperation, type ApiOperation } from './operation.ts';
import { refuse } from './problem.ts';
import { callOperation, tokenCaller } from './testing.ts';

// The dispatcher through the splat route's handler, with core stubbed: the api.enabled switch,
// the token lookup and the instance's host. Operations of the tests' own exercise input checks,
// scopes, the handler slots and the lookup bound through handleApi.

const peer = vi.hoisted(() => ({ ip: '203.0.113.7' }));
vi.mock('@tanstack/react-start/server', async (original) => ({
  ...(await original<typeof import('@tanstack/react-start/server')>()),
  getRequestIP: () => peer.ip,
}));
const settings = vi.hoisted(() => ({ api: true }));
vi.mock('@peblish/core/settings/read', () => ({
  readSetting: async (key: string) =>
    ({ 'api.enabled': settings.api, 'site.name': '', 'site.description': 'A test instance.', 'registration.enabled': true })[key],
}));
vi.mock('@peblish/core/identity/handles', () => ({
  localHandles: async () => ({
    origin: 'https://feddit.test',
    host: 'feddit.test',
    handle: (name: string) => ({ name, handle: `${name}@feddit.test` }),
  }),
}));
const tokens = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock('@peblish/core/identity/api-tokens', () => ({ principalFromToken: tokens.lookup }));

const { Route } = await import('../routes/api/$.ts');
const { BODY_DEADLINE_MS, BODY_LIMIT, handleApi } = await import('./dispatch.ts');
const { operation: siteOperation } = await import('./operations/site.ts');
const { operation: tokenOperation } = await import('./operations/token.ts');

const good = 'pblp_good';
const mira = '019a0000-0000-7000-8000-0000000000a1';
const caller = (scopes: ApiScope[], tokenId = '019a0000-0000-7000-8000-0000000000c1', userId = mira): TokenPrincipal & { ok: true } => ({
  ok: true,
  principal: { kind: 'local', actorId: '019a0000-0000-7000-8000-0000000000a2', siteRole: 'user' },
  tokenId,
  userId,
  name: 'mira',
  token: { name: 'script', scopes, expiresAt: new Date('2027-03-01T00:00:00.000Z') },
});

beforeEach(() => {
  resetLimits();
  settings.api = true;
  peer.ip = '203.0.113.7';
  tokens.lookup.mockReset().mockImplementation(async (token: string) => {
    if (token === good) return caller(['read']);
    // pblp_t<n>: a token of the n-th of several accounts; pblp_m<n>: another token of mira's account
    // (the good token's); pblp_admin: admin:read, held by a plain user.
    const numbered = /^pblp_t(\d+)$/.exec(token);
    if (numbered) return caller(['read'], idOf(Number(numbered[1])), accountOf(Number(numbered[1])));
    const mine = /^pblp_m(\d+)$/.exec(token);
    if (mine) return caller(['read'], idOf(1000 + Number(mine[1])));
    if (token === 'pblp_admin') return caller(['admin:read']);
    return { ok: false, reason: 'auth.token_invalid' };
  });
});

const idOf = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const accountOf = (n: number) => `019a0000-0000-7000-9000-${String(n).padStart(12, '0')}`;
const tokenOf = (n: number) => `pblp_t${n}`;

type Handler = (context: { request: Request }) => Promise<Response>;
function call(path: string, init: RequestInit = {}): Promise<Response> {
  const handlers = Route.options.server?.handlers;
  const handler = typeof handlers === 'object' && handlers && 'ANY' in handlers ? handlers.ANY : undefined;
  if (typeof handler !== 'function') throw new Error('the API route has no ANY handler');
  return (handler as Handler)({ request: new Request(`https://feddit.test${path}`, init) });
}
/** An account's answer lists its request and write budgets. */
const accountPolicy = '"account";q=300;w=300, "write";q=120;w=300';
const bearer = (token = good) => ({ headers: { authorization: `Bearer ${token}` } });
const code = async (response: Response) => [response.status, ((await response.json()) as { code?: string }).code];

test('off by default: every path answers 404 api.disabled, with the headers every response carries', async () => {
  settings.api = false;
  for (const path of ['/api/v1/site', '/api/v1/token', '/api/v1/nothing']) {
    const response = await call(path, bearer());
    expect(await code(response)).toEqual([404, 'api.disabled']);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('ratelimit-policy')).toBe('"address";q=60;w=300');
  }
  expect(tokens.lookup).not.toHaveBeenCalled();
});

test('the site summary takes no token and counts against the address', async () => {
  const response = await call('/api/v1/site');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    name: 'feddit.test',
    description: 'A test instance.',
    host: 'feddit.test',
    software: { name: 'peblish', version: expect.any(String) },
    registration: { enabled: true, inviteRequired: true },
  });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('ratelimit')).toMatch(/^"address";r=59;t=\d+$/);
});

test('the token operation: a valid token, a missing one, a bad one, and a cookie that is never read', async () => {
  const ok = await call('/api/v1/token', bearer());
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({
    name: 'script',
    scopes: ['read'],
    expiresAt: '2027-03-01T00:00:00.000Z',
    owner: { id: '019a0000-0000-7000-8000-0000000000a2', handle: 'mira@feddit.test', siteRole: 'user' },
  });
  expect(ok.headers.get('ratelimit-policy')).toBe(accountPolicy);

  const missing = await call('/api/v1/token', { headers: { cookie: 'better-auth.session_token=abc' } });
  expect(await code(missing)).toEqual([401, 'auth.required']);
  expect(missing.headers.get('www-authenticate')).toBe('Bearer');
  expect(tokens.lookup).toHaveBeenCalledTimes(1);

  const bad = await call('/api/v1/token', bearer('pblp_bad'));
  expect(await code(bad)).toEqual([401, 'auth.token_invalid']);
  expect(bad.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
  expect(await code(await call('/api/v1/token', { headers: { authorization: 'Basic bWlyYTpwdw==' } }))).toEqual([
    401,
    'auth.token_invalid',
  ]);
  // The token never comes back in an answer.
  expect(await (await call('/api/v1/token', bearer('pblp_secret'))).text()).not.toContain('pblp_secret');
});

test('an unknown path is 404, a known path with another method 405 with Allow', async () => {
  expect(await code(await call('/api/v1/nothing'))).toEqual([404, 'api.not_found']);
  expect(await code(await call('/api/v2/site'))).toEqual([404, 'api.not_found']);
  const wrong = await call('/api/v1/site', { method: 'DELETE' });
  expect(await code(wrong)).toEqual([405, 'api.method_not_allowed']);
  expect(wrong.headers.get('allow')).toBe('GET');
});

test('a preflight is answered without counting, for any origin, without credentials', async () => {
  for (let i = 0; i < budgets.address.limit + 5; i += 1) {
    const preflight = await call('/api/v1/token', { method: 'OPTIONS', headers: { origin: 'https://app.example' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toBe('Authorization, Content-Type');
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull();
  }
  expect((await call('/api/v1/site')).status).toBe(200);
});

test("the address budget runs out with Retry-After; a token seen valid from that address keeps its account's", async () => {
  expect((await call('/api/v1/token', bearer())).status).toBe(200);
  for (let i = 0; i < budgets.address.limit; i += 1) expect((await call('/api/v1/site')).status).toBe(200);
  const refused = await call('/api/v1/site');
  expect(await code(refused)).toEqual([429, 'rate.limited']);
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(refused.headers.get('ratelimit')).toMatch(/^"address";r=0;t=\d+$/);
  // Failed authentication counts against the address too, so it is refused now.
  expect(await code(await call('/api/v1/token', bearer('pblp_bad')))).toEqual([429, 'rate.limited']);
  expect((await call('/api/v1/token', bearer())).status).toBe(200);
  expect((await call('/api/v1/site', bearer())).status).toBe(200);
});

test('a bearer value not seen valid is counted against its address before its lookup, and given back when it proves valid', async () => {
  expect((await call('/api/v1/token', bearer(tokenOf(1)))).status).toBe(200);
  // That first request of a valid token cost its address nothing.
  expect((await call('/api/v1/site')).headers.get('ratelimit')).toMatch(/^"address";r=59;t=\d+$/);
  for (let i = 1; i < budgets.address.limit; i += 1)
    expect(await code(await call('/api/v1/token', bearer(`pblp_bad${i}`)))).toEqual([401, 'auth.token_invalid']);
  const looked = tokens.lookup.mock.calls.length;
  // Each value counted once: the address is spent now, and further values are refused before any lookup.
  for (const token of ['pblp_bad', tokenOf(2)]) {
    const refused = await call('/api/v1/token', bearer(token));
    expect(await code(refused)).toEqual([429, 'rate.limited']);
    expectPromisedHeaders(refused);
  }
  expect(tokens.lookup).toHaveBeenCalledTimes(looked);
  // A token seen valid is still served, and still looked up.
  expect((await call('/api/v1/token', bearer(tokenOf(1)))).status).toBe(200);
  expect(tokens.lookup).toHaveBeenCalledTimes(looked + 1);
});

test("an account's budget runs out on its own, from any address", async () => {
  for (let i = 0; i < budgets.account.limit; i += 1) await call('/api/v1/token', bearer());
  expect(await code(await call('/api/v1/token', bearer()))).toEqual([429, 'rate.limited']);
  peer.ip = '198.51.100.9';
  expect(await code(await call('/api/v1/token', bearer()))).toEqual([429, 'rate.limited']);
  expect((await call('/api/v1/site')).status).toBe(200);
});

test('every token of one account draws on one request budget; another account keeps its own', async () => {
  for (let i = 0; i < budgets.account.limit; i += 1) expect((await call('/api/v1/token', bearer(`pblp_m${i % 2}`))).status).toBe(200);
  for (const token of ['pblp_m0', 'pblp_m2', good])
    expect(await code(await call('/api/v1/token', bearer(token)))).toEqual([429, 'rate.limited']);
  const other = await call('/api/v1/token', bearer(tokenOf(1)));
  expect(other.status).toBe(200);
  expect(other.headers.get('ratelimit')).toMatch(/^"account";r=299;t=\d+$/);
});

const echo = defineOperation({
  method: 'POST',
  path: '/echo/{id}',
  scope: 'posts:write',
  summary: 'Echo.',
  params: type({ '+': 'reject', id: 'string.uuid' }),
  query: type({ '+': 'reject', 'limit?': '1 <= number.integer <= 50' }),
  body: type({ '+': 'reject', name: '0 < string <= 10' }),
  response: type({ id: 'string', 'limit?': 'number', name: 'string' }),
  handle: async ({ params, query, body }) => ({ id: params.id, ...query, name: body.name }),
});
const id = '019a0000-0000-7000-8000-0000000000e1';
const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  handleApi(
    new Request(`https://feddit.test/api/v1${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${good}`, 'content-type': 'application/json', ...headers },
      body,
    }),
    [echo],
  );

test("a write spends its account's write budget too: refused 429 once spent, while its reads and other accounts go on", async () => {
  tokens.lookup.mockImplementation(async (token: string) => caller(['posts:write'], idOf(1), token === good ? mira : accountOf(1)));
  const ping = defineOperation({
    method: 'GET',
    path: '/ping',
    scope: 'any',
    summary: 'Ping.',
    response: type({}),
    handle: async () => ({}),
  });
  const send = (method: 'GET' | 'POST', token = good) =>
    handleApi(
      new Request(`https://feddit.test/api/v1${method === 'GET' ? '/ping' : `/echo/${id}`}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        ...(method === 'POST' && { body: '{"name":"x"}' }),
      }),
      [echo, ping],
    );

  const first = await send('POST');
  expect(first.status).toBe(200);
  expect(first.headers.get('ratelimit-policy')).toBe(accountPolicy);
  // The nearer of the two: 119 writes left against 299 requests.
  expect(first.headers.get('ratelimit')).toMatch(/^"write";r=119;t=\d+$/);
  for (let i = 1; i < budgets.write.limit; i += 1) expect((await send('POST')).status).toBe(200);
  const refused = await send('POST');
  expect(await code(refused)).toEqual([429, 'rate.limited']);
  expect(refused.headers.get('ratelimit')).toMatch(/^"write";r=0;t=\d+$/);
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);

  // A read spends only the request budget, which the refused write counted against too.
  const read = await send('GET');
  expect(read.status).toBe(200);
  expect(read.headers.get('ratelimit')).toMatch(/^"account";r=178;t=\d+$/);
  expect((await send('POST', 'pblp_other')).status).toBe(200);
});

test('a HEAD request spends no write budget', async () => {
  tokens.lookup.mockImplementation(async () => caller(['posts:write']));
  const head = await handleApi(new Request('https://feddit.test/api/v1/ping', { method: 'HEAD', ...bearer() }), [echo, ping]);
  expect(head.headers.get('ratelimit')).toMatch(/^"account";r=299;t=\d+$/);
  const write = await handleApi(
    new Request(`https://feddit.test/api/v1/echo/${id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${good}`, 'content-type': 'application/json' },
      body: '{"name":"x"}',
    }),
    [echo, ping],
  );
  expect(write.headers.get('ratelimit')).toMatch(/^"write";r=119;t=\d+$/);
});

test('an internal error before any body is opened closes the connection for a large or unmeasured body, as the other early answers do', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  tokens.lookup.mockRejectedValue(new Error('database gone'));
  for (const [headers, connection] of [
    [{ 'transfer-encoding': 'chunked' }, 'close'],
    [{ 'content-length': String(BODY_LIMIT + 1) }, 'close'],
    [{ 'content-length': '12' }, null],
  ] as const) {
    const response = await handleApi(
      new Request('https://feddit.test/api/v1/ping', { headers: { authorization: 'Bearer pblp_unseen', ...headers } }),
      [ping],
    );
    expect(await code(response)).toEqual([500, 'api.internal']);
    expect(response.headers.get('connection')).toBe(connection);
  }
  logged.mockRestore();
});

test('a literal path segment wins over a parameter, whatever the registry order', async () => {
  const search = defineOperation({
    method: 'GET',
    path: '/posts/search',
    scope: 'any',
    summary: 'x',
    response: type({ path: 'string' }),
    handle: async () => ({ path: 'search' }),
  });
  const byId = defineOperation({
    method: 'GET',
    path: '/posts/{id}',
    scope: 'any',
    summary: 'x',
    params: type({ '+': 'reject', id: 'string' }),
    response: type({ path: 'string' }),
    handle: async ({ params }) => ({ path: params.id }),
  });
  const get = async (path: string, operations: ApiOperation[]) =>
    (await handleApi(new Request(`https://feddit.test/api/v1${path}`, bearer()), operations)).json();
  for (const operations of [
    [byId, search],
    [search, byId],
  ]) {
    expect(await get('/posts/search', operations)).toEqual({ path: 'search' });
    expect(await get('/posts/abc', operations)).toEqual({ path: 'abc' });
  }
});

test('a scope the token lacks is 403', async () => {
  expect(await code(await post(`/echo/${id}`, '{"name":"x"}'))).toEqual([403, 'api.scope_missing']);
});

test('input is checked: 422 names each field without echoing it, unknown keys refused, query numbers converted', async () => {
  tokens.lookup.mockResolvedValue(caller(['posts:write']));
  const ok = await post(`/echo/${id}?limit=20`, '{"name":"mira"}');
  expect(await ok.json()).toEqual({ id, limit: 20, name: 'mira' });

  const refused = await post('/echo/not-a-uuid?limit=99&extra=1', '{"name":"far too long a name","admin":true}');
  const body = (await refused.json()) as { status: number; code: string; errors: { path: string; message: string }[] };
  expect([body.status, body.code]).toEqual([422, 'form.invalid']);
  expect(body.errors.map((error) => error.path).sort()).toEqual(['body.admin', 'body.name', 'params.id', 'query.extra', 'query.limit']);
  expect(JSON.stringify(body)).not.toContain('far too long');
});

test('a missing body is an empty one: optional fields need none sent, required ones are named', async () => {
  tokens.lookup.mockResolvedValue(caller(['posts:write']));
  const optional = defineOperation({
    method: 'DELETE',
    path: '/things/{id}',
    scope: 'posts:write',
    status: 204,
    summary: 'Gone.',
    params: type({ '+': 'reject', id: 'string' }),
    body: type({ '+': 'reject', 'reason?': 'string' }),
    handle: async () => {},
  });
  const send = (method: string, path: string, operations: ApiOperation[], body?: string) =>
    handleApi(
      new Request(`https://feddit.test/api/v1${path}`, {
        method,
        headers: { authorization: `Bearer ${good}`, ...(body !== undefined && { 'content-type': 'application/json' }) },
        ...(body !== undefined && { body }),
      }),
      operations,
    );
  expect((await send('DELETE', '/things/a', [optional])).status).toBe(204);
  expect((await send('DELETE', '/things/a', [optional], '{"reason":"x"}')).status).toBe(204);
  const required = await send('POST', `/echo/${id}`, [echo]);
  expect(await required.json()).toMatchObject({ status: 422, errors: [{ path: 'body.name' }] });
  // An operation that takes no body still refuses one.
  const none = defineOperation({
    method: 'POST',
    path: '/bare',
    scope: 'posts:write',
    status: 204,
    summary: 'Bare.',
    handle: async () => {},
  });
  expect((await send('POST', '/bare', [none])).status).toBe(204);
  expect(await code(await send('POST', '/bare', [none], '{"x":1}'))).toEqual([422, 'form.invalid']);
  expect(await code(await send('POST', '/bare', [none], 'null'))).toEqual([422, 'form.invalid']);
});

test('the body is JSON of at most 256 KiB, whatever Content-Length says', async () => {
  tokens.lookup.mockResolvedValue(caller(['posts:write']));
  expect(await code(await post(`/echo/${id}`, 'name=x', { 'content-type': 'application/x-www-form-urlencoded' }))).toEqual([
    415,
    'api.unsupported_media_type',
  ]);
  expect(await code(await post(`/echo/${id}`, '{"name":'))).toEqual([400, 'api.malformed_json']);
  const huge = JSON.stringify({ name: 'x'.repeat(256 * 1024) });
  expect(await code(await post(`/echo/${id}`, huge))).toEqual([413, 'api.body_too_large']);
  expect(await code(await post(`/echo/${id}`, huge, { 'content-length': '12' }))).toEqual([413, 'api.body_too_large']);
});

/** The headers the contract promises on every answer, and Retry-After on a 429 or 503. */
function expectPromisedHeaders(response: Response) {
  const { headers } = response;
  expect(headers.get('cache-control')).toBe('private, no-store');
  expect(headers.get('x-content-type-options')).toBe('nosniff');
  expect(headers.get('ratelimit-policy')).toMatch(/^("address";q=60;w=300|"account";q=300;w=300, "write";q=120;w=300)$/);
  expect(headers.get('ratelimit')).toMatch(/^"(account|write|address)";r=\d+;t=\d+$/);
  if (response.status === 429 || response.status === 503) expect(Number(headers.get('retry-after'))).toBeGreaterThan(0);
}

/** An operation whose handler waits until `open()`, recording each caller's token as it starts; `outbound` fetches from other servers. */
function held({ path = '/slow', outbound }: { path?: `/${string}`; outbound?: true } = {}) {
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  const started: string[] = [];
  const operation = defineOperation({
    method: 'GET',
    path,
    scope: 'any',
    summary: 'Slow.',
    outbound,
    response: type({ done: 'boolean' }),
    handle: async ({ caller }) => {
      started.push(caller.tokenId);
      await gate;
      return { done: true };
    },
  });
  return { operation, open, started };
}

const send = (operations: ApiOperation[], path: string, token?: string, init: RequestInit = {}) =>
  handleApi(
    new Request(`https://feddit.test/api/v1${path}`, { ...init, headers: token === undefined ? {} : { authorization: `Bearer ${token}` } }),
    operations,
  );

test('a request that will be refused answers at once without a handler slot, while every slot and place in line is taken', async () => {
  const slow = held();
  const scoped = defineOperation({
    method: 'GET',
    path: '/scoped',
    scope: 'posts:write',
    summary: 'x',
    response: type({}),
    handle: async () => ({}),
  });
  const admin = defineOperation({
    method: 'GET',
    path: '/admin',
    scope: 'admin:read',
    summary: 'x',
    response: type({}),
    handle: async () => ({}),
  });
  const operations = [slow.operation, scoped, admin];
  const holders = Array.from({ length: (cap.running + cap.queued) / cap.perCaller }, (_, n) => tokenOf(n));
  const other = tokenOf(holders.length);
  for (const token of [...holders, other, 'pblp_admin']) await send(operations, '/nothing', token);

  const running = holders.flatMap((token) => [send(operations, '/slow', token), send(operations, '/slow', token)]);
  await vi.waitFor(() => expect(slow.started).toHaveLength(cap.running));
  const busy = await send(operations, '/slow', other);
  expect(await code(busy)).toEqual([503, 'api.busy']);
  expect(busy.headers.get('retry-after')).toBe('2');
  expectPromisedHeaders(busy);

  const refusals: [Promise<Response>, number, string][] = [
    [send(operations, '/slow', 'pblp_bad'), 401, 'auth.token_invalid'],
    [send(operations, '/slow'), 401, 'auth.required'],
    [send(operations, '/scoped', other), 403, 'api.scope_missing'],
    [send(operations, '/admin', 'pblp_admin'), 403, 'auth.admin_required'],
    [send(operations, '/nothing', other), 404, 'api.not_found'],
    [send(operations, '/slow', other, { method: 'POST' }), 405, 'api.method_not_allowed'],
  ];
  for (const [response, status, reason] of refusals) {
    const answer = await response;
    expect(await code(answer)).toEqual([status, reason]);
    expectPromisedHeaders(answer);
  }
  let last = busy;
  for (let i = 0; i <= budgets.address.limit; i += 1) last = await send(operations, '/slow');
  expect(await code(last)).toEqual([429, 'rate.limited']);
  expectPromisedHeaders(last);

  // A slot is held only while its handler runs: every one comes back.
  slow.open();
  expect((await Promise.all(running)).map((response) => response.status)).toEqual(running.map(() => 200));
  expect((await send(operations, '/slow', other)).status).toBe(200);
});

test('one account runs at most its share of the handler slots, and the other accounts keep the rest', async () => {
  const slow = held();
  for (const n of [0, 1, 2]) await send([slow.operation], '/nothing', tokenOf(n));
  const mine = [send([slow.operation], '/slow', tokenOf(0)), send([slow.operation], '/slow', tokenOf(0))];
  await vi.waitFor(() => expect(slow.started).toHaveLength(cap.perCaller));
  const over = await send([slow.operation], '/slow', tokenOf(0));
  expect(await code(over)).toEqual([503, 'api.busy']);
  expectPromisedHeaders(over);

  const others = [send([slow.operation], '/slow', tokenOf(1)), send([slow.operation], '/slow', tokenOf(2))];
  await vi.waitFor(() => expect(slow.started).toHaveLength(cap.running));
  expect(slow.started.filter((id) => id === idOf(0))).toHaveLength(cap.perCaller);
  slow.open();
  expect((await Promise.all([...mine, ...others])).map((response) => response.status)).toEqual([200, 200, 200, 200]);
  expect((await send([slow.operation], '/slow', tokenOf(0))).status).toBe(200);
});

test('every token of one account shares one share of the handler slots; another account keeps its own', async () => {
  const slow = held();
  for (const token of ['pblp_m0', 'pblp_m1', 'pblp_m2', tokenOf(1)]) await send([slow.operation], '/nothing', token);
  const mine = [send([slow.operation], '/slow', 'pblp_m0'), send([slow.operation], '/slow', 'pblp_m1')];
  await vi.waitFor(() => expect(slow.started).toHaveLength(cap.perCaller));
  expect(await code(await send([slow.operation], '/slow', 'pblp_m2'))).toEqual([503, 'api.busy']);

  const other = send([slow.operation], '/slow', tokenOf(1));
  await vi.waitFor(() => expect(slow.started).toHaveLength(cap.perCaller + 1));
  slow.open();
  expect((await Promise.all([...mine, other])).map((response) => response.status)).toEqual([200, 200, 200]);
});

test('an operation that fetches from other servers takes a slot of its own pool, one per account, and leaves the main slots to the rest', async () => {
  const fetching = held({ path: '/fetch', outbound: true });
  const slow = held();
  const operations = [fetching.operation, slow.operation];
  const accounts = outboundCap.running + 1 + cap.running;
  for (let n = 0; n < accounts; n += 1) await send(operations, '/nothing', tokenOf(n));

  const fetches = Array.from({ length: outboundCap.running }, (_, n) => send(operations, '/fetch', tokenOf(n)));
  await vi.waitFor(() => expect(fetching.started).toHaveLength(outboundCap.running));
  // An account already fetching is busy at once, though it holds only one of its two places.
  const again = await send(operations, '/fetch', tokenOf(0));
  expect(await code(again)).toEqual([503, 'api.busy']);
  expectPromisedHeaders(again);
  const waiting = send(operations, '/fetch', tokenOf(outboundCap.running));

  // Every main slot is still free for everything else.
  const others = Array.from({ length: cap.running }, (_, n) => send(operations, '/slow', tokenOf(outboundCap.running + 1 + n)));
  await vi.waitFor(() => expect(slow.started).toHaveLength(cap.running));
  expect(fetching.started).toHaveLength(outboundCap.running);

  fetching.open();
  slow.open();
  expect((await Promise.all([...fetches, waiting, ...others])).map((response) => response.status)).toEqual(
    [...fetches, waiting, ...others].map(() => 200),
  );
  expect((await send(operations, '/fetch', tokenOf(0))).status).toBe(200);
});

test('an operation that fetches for some requests alone takes the outbound pool for those, and the main slots for the rest', async () => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  const started: string[] = [];
  const maybe = defineOperation({
    method: 'GET',
    path: '/maybe',
    scope: 'any',
    summary: 'Fetches when asked.',
    query: type({ '+': 'reject', 'fetch?': "'yes'" }),
    outbound: ({ query }) => query.fetch === 'yes',
    response: type({ done: 'boolean' }),
    handle: async ({ caller }) => {
      started.push(caller.tokenId);
      await gate;
      return { done: true };
    },
  });
  for (const n of [0, 1]) await send([maybe], '/nothing', tokenOf(n));

  // One account's two requests that fetch nothing both run, though the outbound pool holds one per account.
  const plain = [send([maybe], '/maybe', tokenOf(0)), send([maybe], '/maybe', tokenOf(0))];
  await vi.waitFor(() => expect(started).toHaveLength(cap.perCaller));
  // A request that fetches runs in the outbound pool, where the same account's second one is busy at once.
  const fetching = send([maybe], '/maybe?fetch=yes', tokenOf(1));
  await vi.waitFor(() => expect(started).toHaveLength(cap.perCaller + 1));
  expect(await code(await send([maybe], '/maybe?fetch=yes', tokenOf(1)))).toEqual([503, 'api.busy']);

  open();
  expect((await Promise.all([...plain, fetching])).map((response) => response.status)).toEqual([200, 200, 200]);
});

test("the outbound pool's line is short, and a slot that never came, or was handed on, gives its account's place back", async () => {
  vi.useFakeTimers();
  try {
    const running = await Promise.all(Array.from({ length: outboundCap.running }, (_, n) => acquireSlot('outbound', `run${n}`)));
    const waiting = Array.from({ length: outboundCap.queued }, (_, n) => acquireSlot('outbound', `wait${n}`));
    // The line is full: refused, and holding nothing.
    expect(await acquireSlot('outbound', 'late')).toBeNull();
    await vi.advanceTimersByTimeAsync(outboundCap.waitMs);
    expect(await Promise.all(waiting)).toEqual(waiting.map(() => null));

    // A wait that ran out holds no place: the same account waits again, and is handed the slot released before it.
    const handed = acquireSlot('outbound', 'wait0');
    expect(await acquireSlot('outbound', 'wait0')).toBeNull();
    running[0]!();
    const slot = await handed;
    expect(slot).not.toBeNull();
    // The account whose slot was handed on holds none, and waits again.
    const back = acquireSlot('outbound', 'run0');
    slot!();
    const last = await back;
    expect(last).not.toBeNull();
    last!();
    running[1]!();
    expect(await acquireSlot('outbound', 'wait0')).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

/** Every numbered token (pblp_t<n>, its own account) and the good one may write. */
function writers() {
  const lookup = tokens.lookup.getMockImplementation()!;
  tokens.lookup.mockImplementation(async (token: string) => {
    const found = await lookup(token);
    return found.ok ? { ...found, token: { ...found.token, scopes: ['posts:write'] } } : found;
  });
}

const ping = defineOperation({
  method: 'GET',
  path: '/ping',
  scope: 'any',
  summary: 'Ping.',
  response: type({}),
  handle: async () => ({}),
});

/** A POST to the echo operation whose body is `stream`. */
const streamed = (token: string, stream: ReadableStream<Uint8Array>) =>
  handleApi(
    new Request(`https://feddit.test/api/v1/echo/${id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: stream,
      // @ts-expect-error Node requires duplex for a streamed request body
      duplex: 'half',
    }),
    [echo, ping],
  );

test("a body still arriving holds its account's share and a body read but no handler slot; one not in full by the deadline is refused 408 and abandoned", async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const logged = vi.spyOn(console, 'error');
  try {
    writers();
    const readers = bodyReads / cap.perCaller;
    // Seen valid first, so the requests below take no lookup permits.
    for (let n = 0; n <= readers + 1; n += 1) expect((await send([ping], '/ping', tokenOf(n))).status).toBe(200);
    const cancelled = vi.fn();
    const unfinished = (token: string) =>
      streamed(
        token,
        new ReadableStream<Uint8Array>({ start: (stream) => stream.enqueue(new TextEncoder().encode('{"name":')), cancel: cancelled }),
      );
    // Real ticks (setImmediate is not faked) let every request started reach its body read.
    const settle = async () => {
      for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    // `connection`: the header the answer carries, set only when it leaves an opened body unread.
    const busy = async (token: string, connection: string | null) => {
      const answer = await post(`/echo/${id}`, '{"name":"x"}', { authorization: `Bearer ${token}` });
      expect(await code(answer)).toEqual([503, 'api.busy']);
      expect(answer.headers.get('retry-after')).toBe('2');
      expect(answer.headers.get('connection')).toBe(connection);
      expectPromisedHeaders(answer);
    };
    // An account with two bodies arriving has no third request past authentication.
    const pending = [unfinished(tokenOf(0)), unfinished(tokenOf(0))];
    await settle();
    await busy(tokenOf(0), null);
    // Once the site's body reads are all taken, no account has another.
    for (let n = 1; n < readers; n += 1) pending.push(unfinished(tokenOf(n)), unfinished(tokenOf(n)));
    await settle();
    await busy(tokenOf(readers), 'close');
    // That refusal lets go of its body too.
    const refusedBody = vi.fn();
    const refused = await streamed(tokenOf(readers), new ReadableStream<Uint8Array>({ cancel: refusedBody }));
    expect(await code(refused)).toEqual([503, 'api.busy']);
    expect(refusedBody).toHaveBeenCalledTimes(1);
    // No handler slot is held by a body still arriving.
    expect((await send([ping], '/ping', tokenOf(readers + 1))).status).toBe(200);

    await vi.advanceTimersByTimeAsync(BODY_DEADLINE_MS);
    for (const response of await Promise.all(pending)) {
      expect(await code(response)).toEqual([408, 'api.body_timeout']);
      expect(response.headers.get('connection')).toBe('close');
      expectPromisedHeaders(response);
    }
    expect(cancelled).toHaveBeenCalledTimes(pending.length);
    // Every share and body read came back.
    for (const token of [tokenOf(0), tokenOf(0), tokenOf(readers)])
      expect((await post(`/echo/${id}`, '{"name":"x"}', { authorization: `Bearer ${token}` })).status).toBe(200);
    expect(logged).not.toHaveBeenCalled();
  } finally {
    logged.mockRestore();
    vi.useRealTimers();
  }
});

test("a body refused, or whose stream fails part-way, gives back its account's share and its body read", async () => {
  writers();
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const huge = JSON.stringify({ name: 'x'.repeat(BODY_LIMIT) });
  const failing = () =>
    streamed(
      good,
      new ReadableStream<Uint8Array>({
        start: (stream) => {
          stream.enqueue(new TextEncoder().encode('{"name":'));
          stream.error(new Error('gone'));
        },
      }),
    );
  const kinds: [() => Promise<Response>, number][] = [
    [() => post(`/echo/${id}`, huge), 413],
    [() => post(`/echo/${id}`, huge, { 'content-length': '12' }), 413],
    [() => post(`/echo/${id}`, '{"name":'), 400],
    [() => post(`/echo/${id}`, 'name=x', { 'content-type': 'text/plain' }), 415],
    [failing, 500],
  ];
  for (const [attempt, status] of kinds)
    for (let i = 0; i <= Math.max(bodyReads, cap.perCaller); i += 1) expect((await attempt()).status).toBe(status);
  expect((await post(`/echo/${id}`, '{"name":"x"}')).status).toBe(200);
  expect(logged.mock.calls.flat().join(' ')).not.toContain(good);
  logged.mockRestore();
});

test('an answer sent before an opened body is read to its end cancels the body and closes the connection; one sent before the body is opened leaves the body alone and closes only for a large or unmeasured body', async () => {
  writers();
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const encode = (text: string) => new TextEncoder().encode(text);
  const sent = (chunks: Uint8Array[], options: { fail?: boolean; headers?: Record<string, string>; token?: string } = {}) => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start: (stream) => {
        for (const chunk of chunks) stream.enqueue(chunk);
        if (options.fail) stream.error(new Error('gone'));
      },
      cancel,
    });
    const request = new Request(`https://feddit.test/api/v1/echo/${id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${options.token ?? good}`, 'content-type': 'application/json', ...options.headers },
      body,
      // @ts-expect-error Node requires duplex for a streamed request body
      duplex: 'half',
    });
    return { answer: handleApi(request, [echo]), cancel };
  };
  const half = encode('x'.repeat(BODY_LIMIT / 2 + 1));
  const kinds = [
    // Declared over the limit: refused before a byte is read.
    { attempt: () => sent([encode('{')], { headers: { 'content-length': String(BODY_LIMIT + 1) } }), status: 413 },
    // Sent without a length and found over the limit part-way.
    { attempt: () => sent([half, half, encode('more')]), status: 413 },
    // The stream fails part-way.
    { attempt: () => sent([encode('{"name":')], { fail: true }), status: 500 },
  ];
  for (const { attempt, status } of kinds) {
    const { answer, cancel } = attempt();
    const response = await answer;
    expect(response.status).toBe(status);
    expect(response.headers.get('connection')).toBe('close');
    // A stream that failed is already done with; there is nothing left to cancel.
    if (status !== 500) expect(cancel).toHaveBeenCalledTimes(1);
  }
  // A refusal before the read never opens the body.
  tokens.lookup.mockResolvedValue(caller(['read']));
  const { answer, cancel } = sent([encode('x'.repeat(BODY_LIMIT + 1))]);
  const refused = await answer;
  expect(await code(refused)).toEqual([403, 'api.scope_missing']);
  expect(refused.headers.get('connection')).toBeNull();
  expect(cancel).not.toHaveBeenCalled();
  // Declared over the limit, or sent without a length: the connection closes, so the server never reads the rest.
  for (const [headers, connection] of [
    [{ 'content-length': String(BODY_LIMIT + 1) }, 'close'],
    [{ 'transfer-encoding': 'chunked' }, 'close'],
    [{ 'content-length': '12' }, null],
  ] as const) {
    const early = sent([encode('{"name":"x"}')], { headers });
    const response = await early.answer;
    expect(await code(response)).toEqual([403, 'api.scope_missing']);
    expect(response.headers.get('connection')).toBe(connection);
    expect(early.cancel).not.toHaveBeenCalled();
  }
  logged.mockRestore();
});

test('lookups of bearer values not recently seen valid are bounded, a share per address; a token seen valid skips the bound and is still looked up each time', async () => {
  const logged = vi.spyOn(console, 'error');
  let resume = () => {};
  const stalled = new Promise<void>((resolve) => (resume = resolve));
  const lookup = tokens.lookup.getMockImplementation()!;
  tokens.lookup.mockImplementation(async (token: string) => {
    if (token.startsWith('pblp_stall')) await stalled;
    return lookup(token);
  });
  expect((await call('/api/v1/token', bearer())).status).toBe(200);
  const stallFrom = (n: number) => {
    peer.ip = `198.51.100.${Math.floor(n / lookups.perAddress)}`;
    return call('/api/v1/token', bearer(`pblp_stall${n}`));
  };

  // One address holds at most its share of the lookups.
  const stalling = Array.from({ length: lookups.perAddress }, (_, n) => stallFrom(n));
  await vi.waitFor(() => expect(tokens.lookup).toHaveBeenCalledTimes(1 + lookups.perAddress));
  peer.ip = '198.51.100.0';
  expect(await code(await call('/api/v1/token', bearer('pblp_other')))).toEqual([503, 'api.busy']);

  // Other addresses take the rest; then none is free for anyone.
  for (let n = lookups.perAddress; n < lookups.running; n += 1) stalling.push(stallFrom(n));
  await vi.waitFor(() => expect(tokens.lookup).toHaveBeenCalledTimes(1 + lookups.running));
  peer.ip = '192.0.2.1';
  const refused = await call('/api/v1/token', bearer('pblp_other'));
  expect(await code(refused)).toEqual([503, 'api.busy']);
  expect(refused.headers.get('retry-after')).toBe('2');
  expect(refused.headers.get('ratelimit')).toMatch(/^"address";/);
  expectPromisedHeaders(refused);
  expect(tokens.lookup).not.toHaveBeenCalledWith('pblp_other');
  // An address whose budget is spent is refused 429 before it would wait for a lookup.
  for (let i = 0; i < budgets.address.limit; i += 1) await call('/api/v1/site');
  expect(await code(await call('/api/v1/token', bearer('pblp_other')))).toEqual([429, 'rate.limited']);

  // The token seen valid skips the bound, and its authority is read again.
  peer.ip = '203.0.113.7';
  expect((await call('/api/v1/token', bearer())).status).toBe(200);
  expect(tokens.lookup).toHaveBeenCalledTimes(1 + lookups.running + 1);
  tokens.lookup.mockImplementationOnce(async () => ({ ok: false, reason: 'auth.token_invalid' }));
  expect(await code(await call('/api/v1/token', bearer()))).toEqual([401, 'auth.token_invalid']);
  // Once refused it is no longer on the record, so it waits for a free lookup like any other.
  expect(await code(await call('/api/v1/token', bearer()))).toEqual([503, 'api.busy']);

  resume();
  for (const response of await Promise.all(stalling)) expect(await code(response)).toEqual([401, 'auth.token_invalid']);
  expect((await call('/api/v1/token', bearer())).status).toBe(200);
  expect(logged).not.toHaveBeenCalled();
  logged.mockRestore();
});

test('the record of tokens seen valid expires and is capped, the oldest forgotten first', () => {
  const now = Date.now();
  for (let n = 0; n <= maxKeys; n += 1) recordLookup(`pblp_seen${n}`, true, now);
  expect(seenValid('pblp_unseen', now)).toBe(false);
  expect(seenValid('pblp_seen0', now)).toBe(false);
  expect(seenValid('pblp_seen1', now + lookups.rememberMs - 1)).toBe(true);
  expect(seenValid(`pblp_seen${maxKeys}`, now + lookups.rememberMs)).toBe(false);
});

test("an account's windows are kept however many addresses call, while the addresses' own record is capped", () => {
  const now = Date.now();
  spend('account', mira, now);
  spend('write', mira, now);
  for (let n = 0; n <= maxKeys; n += 1) spend('address', `address-${n}`, now);
  expect(peek('account', mira, now).remaining).toBe(budgets.account.limit - 1);
  expect(peek('write', mira, now).remaining).toBe(budgets.write.limit - 1);
  // Past the cap the oldest address is forgotten, as before.
  expect(peek('address', 'address-0', now).remaining).toBe(budgets.address.limit);
  expect(peek('address', `address-${maxKeys}`, now).remaining).toBe(budgets.address.limit - 1);
});

test('an operation that throws is a 500 that says nothing of it, and gives its slot back, in either pool', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken = defineOperation({
    method: 'GET',
    path: '/broken',
    scope: 'none',
    summary: 'Broken.',
    response: type({}),
    handle: async () => {
      throw new Error(`token ${good} leaked`);
    },
  });
  const fetching = defineOperation({
    method: 'GET',
    path: '/broken-fetch',
    scope: 'none',
    summary: 'Broken while fetching.',
    outbound: true,
    response: type({}),
    handle: async () => {
      throw new Error('remote gone');
    },
  });
  for (const path of ['/broken', '/broken-fetch'])
    for (let i = 0; i <= cap.perCaller; i += 1) {
      const response = await handleApi(new Request(`https://feddit.test/api/v1${path}`, bearer()), [broken, fetching]);
      expect(await code(response)).toEqual([500, 'api.internal']);
    }
  expect(error.mock.calls.flat().join(' ')).not.toContain(good);
  error.mockRestore();
});

test('the registered operations answer exactly their declared response shapes', async () => {
  expect((await callOperation(siteOperation)).status).toBe(200);
  expect((await callOperation(tokenOperation, { caller: tokenCaller(['read']) })).status).toBe(200);
});

test("an elevated admin's token: admin on an admin:* operation, a plain user elsewhere; GET /token reports admin", async () => {
  const admin = { ok: true as const, ...tokenCaller(['read', 'admin:read'], 'admin') };
  tokens.lookup.mockResolvedValue(admin);
  const roleAt = (scope: 'read' | 'admin:read') =>
    defineOperation({
      method: 'GET',
      path: `/role/${scope.replace(':', '-')}`,
      scope,
      summary: 'Role.',
      response: type({ siteRole: "'user' | 'admin'" }),
      handle: async ({ caller }) => ({ siteRole: caller.principal.siteRole }),
    });
  const operations = [roleAt('read'), roleAt('admin:read'), tokenOperation];
  const get = async (path: string) => (await handleApi(new Request(`https://feddit.test/api/v1${path}`, bearer()), operations)).json();
  expect(await get('/role/admin-read')).toEqual({ siteRole: 'admin' });
  expect(await get('/role/read')).toEqual({ siteRole: 'user' });
  expect(await get('/token')).toMatchObject({ owner: { siteRole: 'admin' } });
});

test('an admin:* operation refuses a demoted owner and a token that is not elevated, before its handler', async () => {
  // Core gives both a plain user's principal whatever scopes the token carries (api-tokens.test.ts).
  const handle = vi.fn(async () => ({}));
  const adminRead = defineOperation({
    method: 'POST',
    path: '/admin/thing',
    scope: 'admin:read',
    summary: 'Admin.',
    body: type({ '+': 'reject', name: 'string' }),
    response: type({}),
    handle,
  });
  const post = () =>
    handleApi(
      new Request('https://feddit.test/api/v1/admin/thing', {
        method: 'POST',
        headers: { authorization: `Bearer ${good}`, 'content-type': 'application/json' },
        body: '{"name":"x"}',
      }),
      [adminRead],
    );
  const demoted = { ok: true as const, ...tokenCaller(['admin:read'], 'user') };
  const notElevated = { ok: true as const, ...tokenCaller(['read', 'admin:read'], 'user') };
  for (const found of [demoted, notElevated]) {
    tokens.lookup.mockResolvedValueOnce(found);
    expect(await code(await post())).toEqual([403, 'auth.admin_required']);
  }
  expect(handle).not.toHaveBeenCalled();
  tokens.lookup.mockResolvedValueOnce({ ok: true as const, ...tokenCaller(['admin:read'], 'admin') });
  expect((await post()).status).toBe(200);
  expect(handle).toHaveBeenCalledTimes(1);
});

test('a site ban is 401 when the token lookup finds it, and 403 when it lands after the lookup', async () => {
  tokens.lookup.mockImplementationOnce(async () => ({ ok: false, reason: 'auth.site_banned' }));
  const atLookup = await call('/api/v1/token', bearer());
  expect(await code(atLookup)).toEqual([401, 'auth.site_banned']);
  expect(atLookup.headers.get('www-authenticate')).toBe('Bearer');
  const banned = defineOperation({
    method: 'POST',
    path: '/banned',
    scope: 'any',
    summary: 'Banned in between.',
    response: type({}),
    handle: async () => refuse('auth.site_banned'),
  });
  const response = await handleApi(new Request('https://feddit.test/api/v1/banned', { ...bearer(), method: 'POST' }), [banned]);
  expect(await code(response)).toEqual([403, 'auth.site_banned']);
});

test("a handler's refusal leaves through the dispatcher with its status and its own Retry-After", async () => {
  const limited = defineOperation({
    method: 'GET',
    path: '/limited',
    scope: 'any',
    summary: 'Limited.',
    response: type({}),
    handle: async () => refuse('rate.limited', { headers: { 'retry-after': '600' } }),
  });
  const response = await handleApi(new Request('https://feddit.test/api/v1/limited', bearer()), [limited]);
  expect(await code(response)).toEqual([429, 'rate.limited']);
  expect(response.headers.get('retry-after')).toBe('600');
  expect(response.headers.get('ratelimit-policy')).toBe(accountPolicy);
});
