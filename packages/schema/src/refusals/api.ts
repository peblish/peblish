// The token-authenticated JSON API (/api/v1): its tokens and its own refusals.
// Token refusals come from core's identity/api-tokens.ts; the api.* ones from web's dispatcher.
export const refusals = {
  'auth.token_invalid': 'The bearer token is malformed, fails its checksum, is unknown or was revoked.',
  'auth.token_expired': 'The bearer token has passed its expiry.',
  'token.name_invalid': 'A token name must be 1 to 80 characters after trimming.',
  'token.scopes_invalid': 'A token needs at least one scope, each a known one, none repeated.',
  'token.scope_ineligible': 'An admin:* scope needs a site admin with two-factor on, in a session that passed it.',
  'token.code_invalid': 'An admin:* scope needs a current code from the authenticator app, not used before; this one was missing or wrong.',
  'token.code_locked': "The account's second factor is locked for a while after too many wrong codes at sign-in (the sign-in lockout).",
  'token.expiry_invalid': 'A token expires in 1 to 365 days, at most 90 with any mod:* or admin:* scope.',
  'token.limit': 'The account already has the most live tokens it may hold (20).',
  'api.disabled': 'The site setting api.enabled is off.',
  'api.not_found': 'No API operation has this path.',
  'api.method_not_allowed': 'The API operation at this path does not take this method.',
  'api.scope_missing': "The token's scopes do not include the one the operation needs.",
  'api.body_too_large': 'A JSON request body may be at most 256 KiB.',
  'api.body_timeout': 'The request body did not arrive in full within the time the API allows.',
  'api.unsupported_media_type': 'A request body must be application/json.',
  'api.malformed_json': 'The request body is not valid JSON.',
  'api.busy': 'The API, or this account, is serving as many requests as it may at once; try again after Retry-After.',
  'api.internal': 'The operation failed on the server.',
};
