import type { FieldError, Problem } from '@peblish/schema/api/wire';
import { describeRefusal, type RefusalReason } from '@peblish/schema/refusal';

// The API's errors: RFC 9457 problems whose `code` is a reason code, and the one table that
// gives each code its HTTP status. A handler answers a refusal with `refuse(reason)` or
// `unwrap(result)`; the operation's runner (operation.ts) turns it into the problem.

/** The API's codes: core's refusals and the two form errors web already uses. */
export type ApiCode = RefusalReason | 'form.invalid' | 'rate.limited';

export type ProblemStatus = 400 | 401 | 403 | 404 | 405 | 408 | 409 | 413 | 415 | 422 | 429 | 500 | 503;

const titles: Record<ProblemStatus, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/**
 * The status of each code. A code not listed is 422: a request the operation understood but
 * cannot act on. Core hides what a caller may not see as target.not_found, so that is 404 and
 * an operation passes core's reason on unchanged rather than checking visibility itself.
 * The dispatcher answers every refusal of the token lookup 401 whatever its code, so a token
 * whose owner is site-banned is 401 auth.site_banned; this table's 403 for that code is for a
 * ban that lands after the lookup, which core's recheck refuses inside the operation.
 */
const statusTable: [ProblemStatus, readonly ApiCode[]][] = [
  [400, ['api.malformed_json']],
  [401, ['auth.required', 'auth.token_invalid', 'auth.token_expired', 'auth.actor_deleted']],
  [
    403,
    [
      'auth.admin_required',
      'auth.site_banned',
      'auth.email_unverified',
      'auth.two_factor_required',
      'auth.two_factor_sign_in_required',
      'admin.two_factor_required',
      'age.declaration_required',
      'age.under_16',
      'api.scope_missing',
      'token.scope_ineligible',
      'site.disabled',
      'target.protected',
      'mod.moderator_required',
      'mod.announce_mismatch',
      'community.owner_required',
      'community.owner_change_unavailable',
      'community.banned',
      'community.posting_restricted',
      'community.not_local',
      'post.author_required',
      'post.group_cannot_act',
      'post.locked',
      'comment.author_required',
      'comment.group_cannot_act',
      'profile.not_own',
      'notification.not_yours',
      'report.admin_only',
      'ban.origin_mismatch',
      'ban.not_remote',
      'peer.blocked',
      'instance.blocked',
      'content.nsfw_rejected',
    ],
  ],
  [
    404,
    [
      'target.not_found',
      'target.deleted',
      'community.deleted',
      'community.removed',
      'invite.unknown',
      'api.disabled',
      'api.not_found',
      'target.gone',
    ],
  ],
  [405, ['api.method_not_allowed']],
  [
    409,
    [
      'target.removed',
      'target.not_removed',
      'target.locked',
      'target.not_locked',
      'target.pinned',
      'target.not_pinned',
      'target.banned',
      'target.not_banned',
      'target.site_banned',
      'target.not_site_banned',
      'post.not_deleted',
      'post.id_conflict',
      'comment.not_deleted',
      'community.role_unchanged',
      'community.create_limit',
      'report.duplicate',
      'report.not_open',
      'follow.mismatch',
      'follow.not_pending',
      'pin.not_followed',
      'block.limit',
      'token.limit',
      'media.not_pending',
      'media.not_quarantined',
      'media.already_decided',
      'media.hash_exists',
      'page.not_published',
      'name.taken',
      'email.taken',
      'admin.exists',
      'invite.expired',
      'invite.exhausted',
      'invite.revoked',
      'registration.capped',
    ],
  ],
  [408, ['api.body_timeout']],
  [413, ['api.body_too_large', 'media.too_large']],
  [415, ['api.unsupported_media_type']],
  [429, ['rate.limited', 'community.rate_limited', 'community.attempts_limited']],
  [500, ['api.internal']],
  [503, ['api.busy', 'media.scan_unavailable', 'resolve.paused', 'peer.unreachable']],
];
const statuses = new Map(statusTable.flatMap(([status, codes]) => codes.map((code) => [code, status] as const)));

export const statusOf = (code: ApiCode): ProblemStatus => statuses.get(code) ?? 422;

const otherCodes: Record<Exclude<ApiCode, RefusalReason>, string> = {
  'form.invalid': 'The request does not match what the operation takes; `errors` lists each field.',
  'rate.limited':
    "A budget is spent; try again after Retry-After. A valid token has its own request budget, other requests their address's; writes also spend the account's action budgets, shared with the website.",
};
const detailOf = (code: ApiCode) => (code === 'form.invalid' || code === 'rate.limited' ? otherCodes[code] : describeRefusal(code));

export type ProblemExtra = { status?: ProblemStatus; errors?: FieldError[]; headers?: HeadersInit };

/** A problem+json response; the status is the code's own unless `extra.status` names one. A 401 carries the bearer challenge. */
export function problem(code: ApiCode, extra: ProblemExtra = {}): Response {
  const status = extra.status ?? statusOf(code);
  const body: Problem = { type: 'about:blank', title: titles[status], status, detail: detailOf(code), code };
  if (extra.errors) body.errors = extra.errors;
  const headers = new Headers(extra.headers);
  headers.set('content-type', 'application/problem+json');
  if (status === 401 && !headers.has('www-authenticate')) headers.set('www-authenticate', 'Bearer');
  return new Response(JSON.stringify(body), { status, headers });
}

// A brand rather than instanceof: the web build can hold two copies of a module.
const brand = Symbol.for('peblish.api.refusal');

/** A refusal thrown from a handler; the runner answers it as a problem. Throw it with refuse(). */
export class ApiRefusal extends Error {
  readonly [brand] = true;
  readonly code: ApiCode;
  readonly extra: ProblemExtra;
  constructor(code: ApiCode, extra: ProblemExtra = {}) {
    super(code);
    this.code = code;
    this.extra = extra;
  }
}

export const isApiRefusal = (error: unknown): error is ApiRefusal => typeof error === 'object' && error !== null && brand in error;

/**
 * Ends the operation with a refusal. The status comes from the table above; pass `status` only
 * where the table cannot know (the same code meaning something else in this operation).
 */
export function refuse(code: ApiCode, extra?: ProblemExtra): never {
  throw new ApiRefusal(code, extra);
}

/** A core result's value, or its refusal thrown: `const made = unwrap(await createReportAs(...))`. */
export function unwrap<R extends { ok: true } | { ok: false; reason: RefusalReason }>(result: R): Extract<R, { ok: true }> {
  if (!result.ok) refuse((result as { reason: RefusalReason }).reason);
  return result as Extract<R, { ok: true }>;
}
