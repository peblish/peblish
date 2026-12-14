import type { TokenPrincipal } from '@peblish/core/identity/api-tokens';
import type { ApiScope } from '@peblish/schema/api/scopes';
import type { FieldError } from '@peblish/schema/api/wire';
import { type, type JsonSchema, type Type } from 'arktype';
import { isApiRefusal, problem } from './problem.ts';

// One API operation per file in api/operations/ (scripts/gen.ts registers them, so lanes add
// files without editing a shared list). `scope` is required: a scope the token must carry,
// 'any' for any valid token, or 'none' for the few operations that take no token. Validators come
// from @peblish/schema/api and are plain data, so each exports to JSON Schema (api/openapi.ts).
// README.md beside this file has the rules for writing one.

export type OperationScope = ApiScope | 'any' | 'none';
export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The request's parts, as the dispatcher read them: path parameters and query values as strings, the body as parsed JSON. */
export type RawInput = { params: Record<string, string>; query: Record<string, string>; body: unknown };

/** What a part of the request was checked against, for the dispatcher and the OpenAPI document. */
export type InputPart = 'params' | 'query' | 'body';

/**
 * The token's owner as an operation sees it. `principal.siteRole` is 'admin' on an operation
 * whose scope is an admin:* one (no other caller reaches one: perform refuses it first);
 * everywhere else the same caller acts as a plain user, so a token's admin reach is exactly its
 * admin:* scopes. `grantedRole` is the role the token carries (GET /token reports it).
 */
export type ApiCaller = TokenPrincipal & { grantedRole: TokenPrincipal['principal']['siteRole'] };

/** The caller an operation of `scope` receives. */
export function callerFor(scope: OperationScope, caller: TokenPrincipal): ApiCaller {
  const grantedRole = caller.principal.siteRole;
  const siteRole = scope.startsWith('admin:') ? grantedRole : 'user';
  return { ...caller, grantedRole, principal: { ...caller.principal, siteRole } };
}

type Context<C, P, Q, B> = {
  params: P;
  query: Q;
  body: B;
  /** The token's owner (see ApiCaller); null for an operation with scope 'none'. */
  caller: C;
  request: Request;
  /** Every registered operation (the OpenAPI document lists them). */
  operations: readonly ApiOperation[];
};

/** The success status: 200 by default, 201 for a create, 204 (no body, no response validator) for an answer with nothing to say. */
export type SuccessStatus = 200 | 201 | 204;

// Method syntax: the implementation of defineOperation takes every overload's handler.
type Answer<C, P, Q, B, R> =
  | { status?: 200 | 201; response: Type<R>; handle(context: Context<C, P, Q, B>): Promise<R> }
  | { status: 204; response?: undefined; handle(context: Context<C, P, Q, B>): Promise<void> };

type Spec<S extends OperationScope, C, P, Q, B, R> = {
  method: ApiMethod;
  /** Under /api/v1, with `{name}` for a path parameter: '/posts/{id}'. */
  path: `/${string}`;
  scope: S;
  /** One line for the OpenAPI document. */
  summary: string;
  params?: Type<P>;
  query?: Type<Q>;
  body?: Type<B>;
  /**
   * Whether this request will fetch from other servers, and so runs in the outbound slots
   * (limits.ts outboundCap): true for every request, or decided from the checked input alone,
   * erring toward true when it cannot tell. Left out, no request fetches.
   */
  outbound?: true | ((input: { params: P; query: Q; body: B }) => boolean);
} & Answer<C, P, Q, B, R>;

export type OperationSchemas = { [K in InputPart]?: JsonSchema } & { response?: JsonSchema };

export type Checked = { ok: true; value: unknown } | { ok: false; errors: FieldError[] };

/** The registry's view of an operation: its types erased behind `run`, which validates the input before the handler sees it. */
export type ApiOperation = {
  method: ApiMethod;
  path: `/${string}`;
  scope: OperationScope;
  summary: string;
  status: SuccessStatus;
  /**
   * Whether this request may fetch from other servers, and so takes its handler slot from the
   * outbound pool. Input that fails the checks never reaches the handler, so it fetches nothing;
   * a decision that throws counts as a fetch.
   */
  outbound: (input: RawInput) => boolean;
  /** Whether it declares `outbound` at all: the operations that can ever fetch (operations.test.ts pins them). */
  mayFetch: boolean;
  /** The response validator, for the tests' output check (api/testing.ts); none on a 204. */
  response?: Type<unknown>;
  /** Each validator as JSON Schema; throws for one that cannot export (api/operations.test.ts checks them all). */
  schemas: () => OperationSchemas;
  run: (input: RawInput, caller: ApiCaller | null, extra: RunExtra) => Promise<Checked>;
};

type RunExtra = { request: Request; operations: readonly ApiOperation[] };

/**
 * Field errors from the error's path and what was expected. ArkType's own message is not used:
 * it repeats the value that was sent.
 */
function fieldErrors(part: InputPart, errors: type.errors): FieldError[] {
  return errors.map((error) => ({ path: [part, ...error.path.map(String)].join('.'), message: `must be ${error.expected}` }));
}

/**
 * Query values arrive as strings; one whose key the query's schema declares a number, an integer
 * or a boolean is converted first, so the validators stay plain data without morphs.
 */
function coerceQuery(schema: JsonSchema | undefined, query: Record<string, string>): Record<string, unknown> {
  const properties = schema && 'properties' in schema ? schema.properties : undefined;
  if (!properties) return query;
  const out: Record<string, unknown> = { ...query };
  for (const [key, value] of Object.entries(query)) {
    const declared = properties[key];
    const kind = declared && typeof declared === 'object' && 'type' in declared ? declared.type : undefined;
    if ((kind === 'integer' || kind === 'number') && /^-?\d+(\.\d+)?$/.test(value)) out[key] = Number(value);
    else if (kind === 'boolean' && (value === 'true' || value === 'false')) out[key] = value === 'true';
  }
  return out;
}

const check = (part: InputPart, validator: Type<unknown> | undefined, value: unknown): Checked => {
  // No validator: the operation takes none of this part, so anything sent is an unknown key.
  if (!validator) {
    const empty = value === undefined || (typeof value === 'object' && value !== null && Object.keys(value).length === 0);
    return empty ? { ok: true, value: {} } : { ok: false, errors: [{ path: part, message: 'must be empty' }] };
  }
  // No body at all is an empty one, so an action whose fields are all optional needs no `{}`.
  const out = validator(part === 'body' && value === undefined ? {} : value);
  return out instanceof type.errors ? { ok: false, errors: fieldErrors(part, out) } : { ok: true, value: out };
};

export function defineOperation<P, Q, B, R>(spec: Spec<'none', null, P, Q, B, R>): ApiOperation;
export function defineOperation<P, Q, B, R>(spec: Spec<ApiScope | 'any', ApiCaller, P, Q, B, R>): ApiOperation;
export function defineOperation(spec: Spec<OperationScope, ApiCaller | null, unknown, unknown, unknown, unknown>): ApiOperation {
  let exported: OperationSchemas | undefined;
  const schemas = () => {
    if (exported) return exported;
    const out: OperationSchemas = {};
    if (spec.response) out.response = spec.response.toJsonSchema();
    if (spec.params) out.params = spec.params.toJsonSchema();
    if (spec.query) out.query = spec.query.toJsonSchema();
    if (spec.body) out.body = spec.body.toJsonSchema();
    return (exported = out);
  };
  const checked = (
    input: RawInput,
  ): { ok: true; value: { params: unknown; query: unknown; body: unknown } } | { ok: false; errors: FieldError[] } => {
    const coerced = coerceQuery(spec.query && schemas().query, input.query);
    const parts = [check('params', spec.params, input.params), check('query', spec.query, coerced), check('body', spec.body, input.body)];
    const errors = parts.flatMap((part) => (part.ok ? [] : part.errors));
    if (errors.length > 0) return { ok: false, errors };
    const [params, query, body] = parts.map((part) => (part.ok ? part.value : undefined));
    return { ok: true, value: { params, query, body } };
  };
  const decide = spec.outbound;
  return {
    method: spec.method,
    path: spec.path,
    scope: spec.scope,
    summary: spec.summary,
    status: spec.status ?? 200,
    outbound: (input) => {
      if (typeof decide !== 'function') return decide ?? false;
      try {
        const valid = checked(input);
        return valid.ok && decide(valid.value);
      } catch {
        return true;
      }
    },
    mayFetch: decide !== undefined,
    response: spec.response,
    schemas,
    run: async (input, caller, { request, operations }) => {
      const valid = checked(input);
      if (!valid.ok) return valid;
      const { params, query, body } = valid.value;
      return { ok: true, value: await spec.handle({ params, query, body, caller, request, operations }) };
    },
  };
}

/**
 * Whether the caller may run the operation as far as site role goes: an admin:* operation runs
 * only for a caller who is an admin now, an admin with two-factor on an elevated token
 * (principalFromToken). The dispatcher asks before it takes a handler slot; perform asks again.
 */
export const adminAllowed = (operation: ApiOperation, caller: TokenPrincipal | null): boolean =>
  !operation.scope.startsWith('admin:') || caller?.principal.siteRole === 'admin';

/**
 * Runs an operation for a caller the dispatcher authenticated and allowed (or none, for scope
 * 'none'): the admin check, the input checks, the handler, then the answer: 422 for bad input, the problem for
 * a refusal, else the operation's success status. Anything else the handler throws propagates
 * (the dispatcher answers 500). The tests' helper (testing.ts) runs operations through here too.
 */
export async function perform(operation: ApiOperation, input: RawInput, caller: TokenPrincipal | null, extra: RunExtra): Promise<Response> {
  if (!adminAllowed(operation, caller)) return problem('auth.admin_required');
  const acting = operation.scope === 'none' || !caller ? null : callerFor(operation.scope, caller);
  try {
    const result = await operation.run(input, acting, extra);
    if (!result.ok) return problem('form.invalid', { errors: result.errors });
    if (operation.status === 204) return new Response(null, { status: 204 });
    return Response.json(result.value, { status: operation.status });
  } catch (error) {
    if (isApiRefusal(error)) return problem(error.code, error.extra);
    throw error;
  }
}
