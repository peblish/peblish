import { Problem } from '@peblish/schema/api/wire';
import type { JsonSchema } from 'arktype';
import type { ApiOperation } from './operation.ts';

// The OpenAPI 3.1 document, generated from the registry (GET /api/v1/openapi.json). JSON Schema
// draft 2020-12 is OpenAPI 3.1's own dialect, so ArkType's export goes in as it is, less the
// per-schema $schema key. Each operation names its scope twice: as the bearer requirement's
// role list (3.1 allows roles for non-OAuth schemes) and as x-peblish-scope. A body whose fields
// are all optional is not required: an absent one is taken as {}. The shared error
// responses are listed once under components and referenced by each operation.

export const BASE = '/api/v1';

const constType = (value: unknown) =>
  value === null ? 'null' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value;

/** Gives each `const` its JSON type, which ArkType leaves out: without one, documentation tools show a literal's type as unknown. */
function typed(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(typed);
  if (!node || typeof node !== 'object') return node;
  const out = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, typed(value)]));
  return 'const' in out && !('type' in out) ? { type: constType(out.const), ...out } : out;
}

const bare = (schema: JsonSchema): JsonSchema => {
  const { $schema: _, ...rest } = schema;
  return typed(rest) as JsonSchema;
};

/** The properties and required keys of an object schema (path parameters, query). */
function fields(schema: JsonSchema | undefined): { name: string; schema: JsonSchema; required: boolean }[] {
  if (!schema || !('properties' in schema) || !schema.properties) return [];
  const required = new Set('required' in schema ? schema.required : []);
  return Object.entries(schema.properties).map(([name, field]) => ({
    name,
    schema: typeof field === 'object' ? bare(field) : {},
    required: required.has(name),
  }));
}

/** 'GET' '/posts/{id}/comments' as getPostsIdComments. */
const operationId = (operation: ApiOperation) =>
  operation.method.toLowerCase() +
  operation.path
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');

/** The first path segment, less any extension: '/posts/{id}' and '/openapi.json' as posts and openapi. */
const tagOf = (operation: ApiOperation) => operation.path.split('/')[1]!.replace(/\..*$/, '');

const shared = {
  '401': 'No valid bearer token (auth.required, auth.token_invalid, ...).',
  '403': 'The token lacks the scope, or the account may not do this.',
  '404': 'No such thing, or one the caller may not see.',
  '408': 'The request body did not arrive in full in time (api.body_timeout).',
  '422': 'The input does not match what the operation takes (form.invalid, with `errors`), or the operation refused it.',
  '429': 'A request or action budget is spent; try again after Retry-After.',
  '503': 'The API is busy; try again after Retry-After.',
} as const;
const problemContent = { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } };

function successOf(operation: ApiOperation, response: JsonSchema | undefined) {
  const description = { 200: 'OK', 201: 'Created', 204: 'No Content' }[operation.status];
  return response ? { description, content: { 'application/json': { schema: bare(response) } } } : { description };
}

export function openApiDocument(operations: readonly ApiOperation[], { origin, version }: { origin: string; version: string }) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const operation of operations) {
    const schemas = operation.schemas();
    const parameters = [
      ...fields(schemas.params).map((field) => ({ name: field.name, in: 'path', required: true, schema: field.schema })),
      ...fields(schemas.query).map((field) => ({ name: field.name, in: 'query', required: field.required, schema: field.schema })),
    ];
    (paths[operation.path] ??= {})[operation.method.toLowerCase()] = {
      operationId: operationId(operation),
      tags: [tagOf(operation)],
      summary: operation.summary,
      'x-peblish-scope': operation.scope,
      security: operation.scope === 'none' ? [] : [{ token: operation.scope === 'any' ? [] : [operation.scope] }],
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(schemas.body
        ? {
            requestBody: {
              required: fields(schemas.body).some((field) => field.required),
              content: { 'application/json': { schema: bare(schemas.body) } },
            },
          }
        : {}),
      responses: {
        [operation.status]: successOf(operation, schemas.response),
        ...Object.fromEntries(
          Object.keys(shared)
            .filter((status) => operation.scope !== 'none' || (status !== '401' && status !== '403'))
            // Only a method that sends a body waits for one.
            .filter((status) => status !== '408' || operation.method !== 'GET')
            .map((status) => [status, { $ref: `#/components/responses/${status}` }]),
        ),
        default: { description: 'A problem (RFC 9457)', content: problemContent },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'peblish API', version },
    servers: [{ url: `${origin}${BASE}` }],
    paths,
    components: {
      securitySchemes: {
        token: { type: 'http', scheme: 'bearer', description: 'An API token (pblp_...).' },
      },
      schemas: { Problem: bare(Problem.toJsonSchema()) },
      responses: Object.fromEntries(
        Object.entries(shared).map(([status, description]) => [status, { description, content: problemContent }]),
      ),
    },
  };
}
