import { ListQuery, listQuery, Page } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { expect, test, vi } from 'vitest';
import { spendActionBudget } from './budget.ts';
import { decodeCursor, encodeCursor, pageLimit, pageOf } from './list.ts';
import { defineOperation } from './operation.ts';
import { refuse, statusOf, unwrap } from './problem.ts';
import { callOperation, tokenCaller } from './testing.ts';

// The pieces every operation uses, through callOperation (the dispatcher's path after
// authentication): refusals, success statuses, the caller's site role by scope, action
// budgets, lists, and the output check itself.

const throttle = vi.hoisted(() => ({ attempt: vi.fn() }));
vi.mock('@peblish/core/identity/throttle', async (original) => ({
  ...(await original<typeof import('@peblish/core/identity/throttle')>()),
  attempt: throttle.attempt,
}));

const answering = (handle: () => Promise<unknown>) =>
  defineOperation({ method: 'GET', path: '/x', scope: 'read', summary: 'x', response: type({}), handle: async () => (await handle(), {}) });
const problemOf = async (handle: () => Promise<unknown>) => {
  const { status, body, headers } = await callOperation(answering(handle), { caller: tokenCaller(['read']) });
  return { status, code: (body as { code: string }).code, headers };
};

test('a refusal is a problem with its status from the one table', async () => {
  expect(await problemOf(async () => refuse('target.not_found'))).toMatchObject({ status: 404, code: 'target.not_found' });
  expect(await problemOf(async () => unwrap({ ok: false, reason: 'mod.moderator_required' }))).toMatchObject({ status: 403 });
  expect(await problemOf(async () => refuse('report.duplicate'))).toMatchObject({ status: 409 });
  expect(await problemOf(async () => refuse('report.self'))).toMatchObject({ status: 422 });
  expect(await problemOf(async () => refuse('report.self', { status: 409 }))).toMatchObject({ status: 409, code: 'report.self' });
  const signIn = await problemOf(async () => refuse('auth.required'));
  expect([signIn.status, signIn.headers.get('www-authenticate')]).toEqual([401, 'Bearer']);
  expect([statusOf('rate.limited'), statusOf('community.attempts_limited'), statusOf('auth.site_banned')]).toEqual([429, 429, 403]);
  expect(unwrap({ ok: true as const, id: 'a' }).id).toBe('a');
});

test('an operation may answer 201 or 204', async () => {
  const create = defineOperation({
    method: 'POST',
    path: '/things',
    scope: 'posts:write',
    status: 201,
    summary: 'Create.',
    response: type({ id: 'string' }),
    handle: async () => ({ id: 'a' }),
  });
  expect(await callOperation(create, { caller: tokenCaller(['posts:write']) })).toMatchObject({ status: 201, body: { id: 'a' } });
  const remove = defineOperation({
    method: 'DELETE',
    path: '/things/{id}',
    scope: 'posts:write',
    status: 204,
    summary: 'Delete.',
    handle: async () => {},
  });
  expect(await callOperation(remove, { caller: tokenCaller(['posts:write']) })).toMatchObject({ status: 204, body: null });
  expect(remove.schemas().response).toBeUndefined();
});

test("admin power reaches only admin:* operations; GET /token's role is the token's", async () => {
  const roleAt = (scope: 'read' | 'admin:read' | 'any') =>
    defineOperation({
      method: 'GET',
      path: '/role',
      scope,
      summary: 'Role.',
      response: type({ siteRole: "'user' | 'admin'", grantedRole: "'user' | 'admin'" }),
      handle: async ({ caller }) => ({ siteRole: caller.principal.siteRole, grantedRole: caller.grantedRole }),
    });
  const admin = tokenCaller(['read', 'admin:read'], 'admin');
  expect((await callOperation(roleAt('admin:read'), { caller: admin })).body).toEqual({ siteRole: 'admin', grantedRole: 'admin' });
  expect((await callOperation(roleAt('read'), { caller: admin })).body).toEqual({ siteRole: 'user', grantedRole: 'admin' });
  expect((await callOperation(roleAt('any'), { caller: admin })).body).toEqual({ siteRole: 'user', grantedRole: 'admin' });
  // A plain user's token never reaches an admin operation.
  expect(await callOperation(roleAt('admin:read'), { caller: tokenCaller(['admin:read']) })).toMatchObject({
    status: 403,
    body: { code: 'auth.admin_required' },
  });
});

test('an action budget is spent per account, as the forms key it; refused is 429 with Retry-After', async () => {
  const comment = defineOperation({
    method: 'POST',
    path: '/comments',
    scope: 'comments:write',
    summary: 'Comment.',
    response: type({}),
    handle: async ({ caller }) => (await spendActionBudget(caller, 'comment'), {}),
  });
  const caller = tokenCaller(['comments:write']);
  throttle.attempt.mockResolvedValueOnce({ allowed: true, refund: async () => {} });
  expect((await callOperation(comment, { caller })).status).toBe(200);
  expect(throttle.attempt).toHaveBeenLastCalledWith('comment', { id: caller.principal.actorId });
  throttle.attempt.mockResolvedValueOnce({ allowed: false, refund: async () => {} });
  const refused = await callOperation(comment, { caller });
  expect([refused.status, (refused.body as { code: string }).code, refused.headers.get('retry-after')]).toEqual([
    429,
    'rate.limited',
    '600',
  ]);
});

test('lists: the shared query and page shape export, cursors round-trip, a bad cursor is a 422 on query.cursor', async () => {
  expect(ListQuery.toJsonSchema()).toMatchObject({
    additionalProperties: false,
    properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } },
  });
  expect(Page(type({ id: 'string' })).toJsonSchema()).toMatchObject({ required: ['items', 'nextCursor'] });
  expect([pageLimit({}), pageLimit({ limit: 7 })]).toEqual([25, 7]);

  const Cursor = type({ id: 'string' });
  const at: { id: string } | null = decodeCursor(Cursor, encodeCursor({ id: 'a' }));
  expect(at).toEqual({ id: 'a' });
  expect(decodeCursor(Cursor, undefined)).toBeNull();
  expect(pageOf([1, 2, 3], 2, (row) => ({ id: String(row) }))).toEqual({ items: [1, 2], nextCursor: encodeCursor({ id: '2' }) });
  expect(pageOf([1, 2], 2, (row) => row)).toEqual({ items: [1, 2], nextCursor: null });

  const list = defineOperation({
    method: 'GET',
    path: '/things',
    scope: 'read',
    summary: 'List.',
    query: type({ '+': 'reject', ...listQuery, 'sort?': "'new' | 'top'" }),
    response: Page(type({ id: 'string' })),
    handle: async ({ query }) => ({
      items: [decodeCursor(Cursor, query.cursor) ?? { id: `${query.sort ?? 'new'}:${pageLimit(query)}` }],
      nextCursor: null,
    }),
  });
  const caller = tokenCaller(['read']);
  expect((await callOperation(list, { caller, query: { limit: '7', sort: 'top' } })).body).toEqual({
    items: [{ id: 'top:7' }],
    nextCursor: null,
  });
  expect((await callOperation(list, { caller, query: { limit: '51' } })).body).toMatchObject({ errors: [{ path: 'query.limit' }] });
  expect((await callOperation(list, { caller, query: { cursor: encodeCursor({ id: 'b' }) } })).body).toEqual({
    items: [{ id: 'b' }],
    nextCursor: null,
  });
  for (const cursor of ['%%%', encodeCursor({ other: 1 }), Buffer.from('not json').toString('base64url')]) {
    expect((await callOperation(list, { caller, query: { cursor } })).body).toMatchObject({
      status: 422,
      code: 'form.invalid',
      errors: [{ path: 'query.cursor' }],
    });
  }
});

test('callOperation fails an answer that drifts from its response shape, extra keys included', async () => {
  const drifting = (value: unknown) =>
    defineOperation({
      method: 'GET',
      path: '/drift',
      scope: 'none',
      summary: 'Drift.',
      response: type({ a: 'string' }),
      handle: async () => value as { a: string },
    });
  await expect(callOperation(drifting({ a: 1 }))).rejects.toThrow(/response shape/);
  // A scoped operation needs a caller that carries its scope, as the dispatcher would insist.
  const scoped = defineOperation({
    method: 'GET',
    path: '/scoped',
    scope: 'read',
    summary: 'x',
    response: type({}),
    handle: async () => ({}),
  });
  await expect(callOperation(scoped)).rejects.toThrow(/caller/);
  await expect(callOperation(scoped, { caller: tokenCaller(['posts:write']) })).rejects.toThrow(/scope/);
  await expect(callOperation(drifting({ a: 'x', secret: 'y' }))).rejects.toThrow(/response shape/);
  expect((await callOperation(drifting({ a: 'x' }))).body).toEqual({ a: 'x' });
});
