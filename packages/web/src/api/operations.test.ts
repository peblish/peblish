import { isOfferedScope, offeredScopes } from '@peblish/schema/api/scopes';
import { type } from 'arktype';
import { expect, test } from 'vitest';
import { apiOperations } from '../registry/api-operations.gen.ts';
import { openApiDocument } from './openapi.ts';
import { defineOperation } from './operation.ts';

test('every registered operation exports each of its validators to JSON Schema', () => {
  expect(apiOperations.length).toBeGreaterThan(0);
  for (const operation of apiOperations) {
    expect(() => operation.schemas(), `${operation.method} ${operation.path}`).not.toThrow();
  }
});

test('a validator that cannot export (a morph) makes schemas() throw, so the check above has teeth', () => {
  const morph = defineOperation({
    method: 'GET',
    path: '/morph',
    scope: 'none',
    summary: 'Morph.',
    response: type('string').pipe((value) => value.length),
    handle: async () => 1,
  });
  expect(() => morph.schemas()).toThrow();
});

test('a token is offered exactly the scopes some operation requires', () => {
  const required = new Set(apiOperations.map((operation) => operation.scope).filter((scope) => scope !== 'any' && scope !== 'none'));
  expect(
    [...required].filter((scope) => !isOfferedScope(scope)),
    'required by an operation but not offered',
  ).toEqual([]);
  expect(
    offeredScopes.filter((scope) => !required.has(scope)),
    'offered without an operation',
  ).toEqual([]);
});

test('only a request that will fetch from other servers takes an outbound slot', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const ask = (key: string, params: Record<string, string>, body: unknown) => {
    const operation = apiOperations.find((each) => `${each.method} ${each.path}` === key);
    if (!operation) throw new Error(`no operation ${key}`);
    return operation.outbound({ params, query: {}, body });
  };
  expect(ask('POST /posts', {}, { communityId: id, title: 'Text' })).toBe(false);
  expect(ask('POST /posts', {}, { communityId: id, url: 'https://example.test/a' })).toBe(true);
  expect(ask('PATCH /posts/{id}', { id }, { title: 'Edited' })).toBe(false);
  expect(ask('PATCH /posts/{id}', { id }, { url: 'https://example.test/b' })).toBe(true);
  expect(ask('POST /resolve', {}, { q: '!books@example.test' })).toBe(true);
  // Every other operation declares no decision, so it never fetches, whatever it is sent.
  const declared = apiOperations.filter((operation) => operation.mayFetch).map((operation) => `${operation.method} ${operation.path}`);
  expect(declared.sort()).toEqual(['PATCH /posts/{id}', 'POST /posts', 'POST /resolve']);
});

test('a decision that throws counts as a fetch; input the checks refuse never reaches the handler, so it fetches nothing', () => {
  const operation = defineOperation({
    method: 'POST',
    path: '/decides',
    scope: 'none',
    summary: 'Decides.',
    body: type({ '+': 'reject', n: 'number' }),
    outbound: ({ body }) => {
      if (body.n > 1) throw new Error('cannot tell');
      return false;
    },
    response: type({}),
    handle: async () => ({}),
  });
  const input = (body: unknown) => ({ params: {}, query: {}, body });
  expect(operation.outbound(input({ n: 1 }))).toBe(false);
  expect(operation.outbound(input({ n: 2 }))).toBe(true);
  expect(operation.outbound(input({ n: 'two' }))).toBe(false);
});

test('no two operations share a method and path', () => {
  const keys = apiOperations.map((operation) => `${operation.method} ${operation.path}`);
  expect(new Set(keys).size).toBe(keys.length);
});

test('the OpenAPI document lists every operation with its scope and the bearer scheme', () => {
  const document = openApiDocument(apiOperations, { origin: 'https://feddit.test', version: '0.1.0' });
  expect(document.openapi).toBe('3.1.0');
  expect(document.servers).toEqual([{ url: 'https://feddit.test/api/v1' }]);
  expect(document.components.securitySchemes.token).toMatchObject({ type: 'http', scheme: 'bearer' });
  for (const operation of apiOperations) {
    const entry = document.paths[operation.path]?.[operation.method.toLowerCase()];
    expect(entry, operation.path).toMatchObject({ 'x-peblish-scope': operation.scope });
  }
  expect(document.paths['/site']?.get).toMatchObject({ security: [] });
  expect(document.paths['/token']?.get).toMatchObject({ security: [{ token: [] }] });
  expect(JSON.stringify(document)).not.toContain('"$schema"');
});

test('operation ids are unique; tags, success statuses and the shared error responses', () => {
  // Samples on paths no real operation uses, so they add to the document rather than replace an entry.
  const made = defineOperation({
    method: 'POST',
    path: '/posts/{id}/samples',
    scope: 'comments:write',
    status: 201,
    summary: 'x',
    params: type({ '+': 'reject', id: 'string' }),
    response: type({ id: 'string' }),
    handle: async () => ({ id: 'a' }),
  });
  const gone = defineOperation({
    method: 'DELETE',
    path: '/posts/{id}/samples/{sampleId}',
    scope: 'posts:write',
    status: 204,
    summary: 'x',
    params: type({ '+': 'reject', id: 'string', sampleId: 'string' }),
    handle: async () => {},
  });
  const operations = [...apiOperations, made, gone];
  const document = openApiDocument(operations, { origin: 'https://feddit.test', version: '0.1.0' });
  const entries = operations.map(
    (operation) => document.paths[operation.path]?.[operation.method.toLowerCase()] as Record<string, unknown>,
  );
  const ids = entries.map((entry) => entry.operationId);
  expect(new Set(ids).size).toBe(ids.length);

  expect(document.paths['/openapi.json']?.get).toMatchObject({ tags: ['openapi'] });
  const create = document.paths['/posts/{id}/samples']?.post as { tags: string[]; responses: Record<string, unknown> };
  expect(create.tags).toEqual(['posts']);
  expect(Object.keys(create.responses).sort()).toEqual(['201', '401', '403', '404', '408', '422', '429', '503', 'default']);
  expect(create.responses['404']).toEqual({ $ref: '#/components/responses/404' });
  const remove = document.paths['/posts/{id}/samples/{sampleId}']?.delete as { responses: Record<string, unknown> };
  expect(remove.responses['204']).toEqual({ description: 'No Content' });
  const siteRead = document.paths['/site']?.get as { responses: object };
  const site = Object.keys(siteRead.responses);
  expect(site).not.toContain('401');
  expect(site).not.toContain('408');
  expect(Object.keys(document.components.responses).sort()).toEqual(['401', '403', '404', '408', '422', '429', '503']);
});

test('a body is required only when one of its fields is', () => {
  const body = (fields: Record<string, string>) =>
    defineOperation({ method: 'POST', path: '/x', scope: 'any', status: 204, summary: 'x', body: type(fields), handle: async () => {} });
  const required = (operation: ReturnType<typeof body>) => {
    const post = openApiDocument([operation], { origin: 'https://feddit.test', version: '0.1.0' }).paths['/x']?.post as {
      requestBody: { required: boolean };
    };
    return post.requestBody.required;
  };
  expect(required(body({ name: 'string' }))).toBe(true);
  expect(required(body({ 'reason?': 'string' }))).toBe(false);
});

test('an operation without a scope does not compile', () => {
  // @ts-expect-error: scope is required
  const unscoped = defineOperation({ method: 'GET', path: '/x', summary: 'x', response: type({}), handle: async () => ({}) });
  expect(unscoped.scope).toBeUndefined();
});
