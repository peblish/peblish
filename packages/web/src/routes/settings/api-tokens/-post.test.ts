import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// The API tokens page's POST handler: what New token's form and a card's Revoke send, through the same
// guards as the other settings forms. Core's token service, the flash and the site setting are stubbed;
// core enforces the rules, so these check what reaches it and what comes back.

const mine = { userId: '019a0000-0000-7000-8000-0000000000a1', actorId: '019a0000-0000-7000-8000-0000000000a2' };
const current = '019a0000-0000-7000-8000-0000000000a3';
const tokenId = '019a0000-0000-7000-8000-0000000000c1';
const secret = `pblp_${'A'.repeat(43)}_AAAAAA`;

const core = vi.hoisted(() => ({
  createToken: vi.fn(),
  revokeToken: vi.fn(),
  putFlash: vi.fn(),
  attempt: vi.fn(),
  apiEnabled: { value: true },
}));
vi.mock('@peblish/core/identity/api-tokens', () => ({
  createToken: core.createToken,
  revokeToken: core.revokeToken,
  listTokens: async () => [],
}));
vi.mock('@peblish/core/identity/flash', () => ({ putFlash: core.putFlash, takeFlash: async () => null }));
vi.mock('@peblish/core/settings/read', () => ({ readSetting: async () => core.apiEnabled.value }));
vi.mock('@peblish/core/identity/throttle', () => ({ attempt: core.attempt }));
const signedIn = vi.hoisted(() => ({ session: null as CurrentSession | null }));
vi.mock('../../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../../server/auth.ts')>();
  return { ...real, formSession: async (request: Request) => real.withSession(request, signedIn.session) };
});
const { handleTokensPost } = await import('./-post.ts');

beforeEach(() => {
  signedIn.session = {
    view: { ...mine, name: 'mira', displayName: null, siteRole: 'user', emailVerified: true, twoFactorEnabled: false, ageDeclaredAt: null },
    sessionId: current,
    email: 'mira@example.test',
    role: 'user',
    sessionCreatedAt: new Date(),
    setCookies: [],
  };
  core.apiEnabled.value = true;
  core.createToken.mockReset().mockResolvedValue({ ok: true, id: tokenId, token: secret, expiresAt: new Date(), elevated: false });
  core.revokeToken.mockReset().mockResolvedValue(true);
  core.putFlash.mockReset().mockResolvedValue(undefined);
  core.attempt.mockReset().mockResolvedValue({ allowed: true, refund: async () => {} });
});

/** A form post from this site, as the browser sends it; `json` as the enhanced form asks. */
function post(fields: [string, string][], { query = '', json = false, origin = 'http://disc.test' } = {}) {
  return handleTokensPost(
    new Request(`http://disc.test/settings/api-tokens${query}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...(json && { accept: 'application/json' }) },
      body: new URLSearchParams(fields),
    }),
  );
}

const create = (extra: [string, string][] = []): [string, string][] => [
  ['intent', 'create'],
  ['name', 'Queue bot'],
  ['preset', 'mod'],
  ['expires', '90'],
  ...extra,
];

test('a cross-site post is refused, and a signed-out one is sent to sign in', async () => {
  expect((await post(create(), { origin: 'http://evil.test' })).status).toBe(403);
  signedIn.session = null;
  const answer = await post(create());
  expect(answer.status).toBe(303);
  expect(answer.headers.get('location')).toBe('/auth/sign-in?redirect=%2Fsettings%2Fapi-tokens');
  expect(core.createToken).not.toHaveBeenCalled();
});

test('a preset becomes its scopes, made in this session; the token goes to the flash, never into the answer', async () => {
  const answer = await post(create(), { json: true });
  expect(core.createToken).toHaveBeenCalledWith({
    userId: mine.userId,
    sessionId: current,
    name: 'Queue bot',
    scopes: ['read', 'mod:read', 'mod:write'],
    days: 90,
  });
  expect(core.putFlash).toHaveBeenCalledWith(current, 'api-token', JSON.stringify({ id: tokenId, token: secret }));
  expect(await answer.text()).toBe(JSON.stringify({ redirect: '/settings/api-tokens' }));

  const plain = await post(create());
  expect(plain.status).toBe(303);
  expect(plain.headers.get('location')).toBe('/settings/api-tokens');
});

test('Choose exactly sends every ticked scope; closed, its boxes are ignored for the preset', async () => {
  const boxes: [string, string][] = [
    ['scopes', 'read'],
    ['scopes', 'mod:read'],
    ['scopes', 'admin:read'],
  ];
  await post(create([...boxes, ['exact', '1']]));
  expect(core.createToken).toHaveBeenLastCalledWith(expect.objectContaining({ scopes: ['read', 'mod:read', 'admin:read'] }));
  await post(create(boxes));
  expect(core.createToken).toHaveBeenLastCalledWith(expect.objectContaining({ scopes: ['read', 'mod:read', 'mod:write'] }));
});

test("core's refusal comes back as its code, and a page without script keeps Choose exactly open", async () => {
  core.createToken.mockResolvedValue({ ok: false, reason: 'token.scopes_invalid' });
  const answer = await post(create([['exact', '1']]), { json: true });
  expect(answer.status).toBe(400);
  expect(await answer.json()).toEqual({ error: 'token.scopes_invalid' });
  const plain = await post(create([['exact', '1']]));
  expect(plain.headers.get('location')).toBe('/settings/api-tokens/new?error=token.scopes_invalid&preset=mod&expires=90&exact=1');
  // A refusal the page has no message for shows as generic.
  core.createToken.mockResolvedValue({ ok: false, reason: 'auth.required' });
  expect(await (await post(create(), { json: true })).json()).toEqual({ error: 'generic' });
  expect(core.putFlash).not.toHaveBeenCalled();
});

test('the authenticator code goes to core as typed; a refusal about it comes back with the choices and never the code', async () => {
  const admin = create([['code', '123 456']]).map(([name, value]) => [name, name === 'preset' ? 'admin' : value] as [string, string]);
  await post(admin);
  expect(core.createToken).toHaveBeenLastCalledWith(
    expect.objectContaining({ scopes: ['read', 'admin:read', 'admin:reports', 'admin:bans'], code: '123 456' }),
  );
  core.putFlash.mockClear();

  for (const reason of ['token.code_invalid', 'token.code_locked']) {
    core.createToken.mockResolvedValue({ ok: false, reason });
    expect(await (await post(admin, { json: true })).json()).toEqual({ error: reason });
    const location = (await post(admin)).headers.get('location');
    expect(location).toBe(`/settings/api-tokens/new?error=${reason}&preset=admin&expires=90`);
    expect(location).not.toContain('123');
  }
  expect(core.putFlash).not.toHaveBeenCalled();
});

test('the authenticator code is read from the posted form only, never from the address', async () => {
  const admin = create().map(([name, value]) => [name, name === 'preset' ? 'admin' : value] as [string, string]);
  await post(admin, { query: '?code=123456' });
  expect(core.createToken).toHaveBeenCalledTimes(1);
  expect(core.createToken.mock.lastCall?.[0].code).toBeUndefined();
});

test('the token budget is spent before core checks a code, on a refused code too', async () => {
  core.createToken.mockResolvedValue({ ok: false, reason: 'token.code_invalid' });
  const admin = create([['code', '000000']]).map(([name, value]) => [name, name === 'preset' ? 'admin' : value] as [string, string]);
  for (let i = 0; i < 3; i += 1) await post(admin);
  expect(core.attempt).toHaveBeenCalledTimes(3);
  expect(core.createToken).toHaveBeenCalledTimes(3);
  core.attempt.mock.invocationCallOrder.forEach((order, i) => expect(order).toBeLessThan(core.createToken.mock.invocationCallOrder[i]!));
  core.attempt.mockResolvedValue({ allowed: false, refund: async () => {} });
  expect((await post(admin)).headers.get('location')).toBe('/settings/api-tokens/new?error=rate.limited&preset=admin&expires=90');
  expect(core.createToken).toHaveBeenCalledTimes(3);
});

test('an unknown preset or expiry is refused before core', async () => {
  for (const fields of [
    create([]).map(([name, value]) => [name, name === 'preset' ? 'owner' : value] as [string, string]),
    create([]).map(([name, value]) => [name, name === 'expires' ? '400' : value] as [string, string]),
  ]) {
    expect(await (await post(fields, { json: true })).json()).toEqual({ error: 'form.invalid' });
  }
  expect(core.createToken).not.toHaveBeenCalled();
});

test('with the API off nothing is made, and a token can still be revoked', async () => {
  core.apiEnabled.value = false;
  expect(await (await post(create(), { json: true })).json()).toEqual({ error: 'api.disabled' });
  expect(core.createToken).not.toHaveBeenCalled();
  const answer = await post([['intent', 'revoke']], { query: `?token=${tokenId}` });
  expect(answer.headers.get('location')).toBe('/settings/api-tokens?revoked=1');
  expect(core.revokeToken).toHaveBeenCalledWith(mine.userId, tokenId);
});

test("revoking a token that is not this account's, or is gone, says so", async () => {
  core.revokeToken.mockResolvedValue(false);
  const answer = await post([['intent', 'revoke']], { query: `?token=${tokenId}` });
  expect(answer.headers.get('location')).toBe('/settings/api-tokens?error=token.not_found');
  expect(await (await post([['intent', 'revoke']], { query: '?token=not-a-uuid', json: true })).json()).toEqual({ error: 'form.invalid' });
});

test("each create spends the account's token budget; once it is spent nothing is made, and revoking spends none", async () => {
  await post(create());
  expect(core.attempt).toHaveBeenCalledWith('api-token', { id: mine.userId });
  core.attempt.mockResolvedValue({ allowed: false, refund: async () => {} });
  core.createToken.mockClear();
  const answer = await post(create(), { json: true });
  expect(answer.status).toBe(429);
  expect(await answer.json()).toEqual({ error: 'rate.limited' });
  expect((await post(create())).headers.get('location')).toBe('/settings/api-tokens/new?error=rate.limited&preset=mod&expires=90');
  expect(core.createToken).not.toHaveBeenCalled();

  core.attempt.mockClear();
  await post([['intent', 'revoke']], { query: `?token=${tokenId}` });
  expect(core.attempt).not.toHaveBeenCalled();
  expect(core.revokeToken).toHaveBeenCalledWith(mine.userId, tokenId);
});
