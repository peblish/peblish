import { createToken, revokeToken } from '@peblish/core/identity/api-tokens';
import { putFlash } from '@peblish/core/identity/flash';
import { attempt } from '@peblish/core/identity/throttle';
import { readSetting } from '@peblish/core/settings/read';
import { type } from 'arktype';
import { forbidden, formSession, sameOrigin } from '../../../server/auth.ts';
import { createdFlash } from './-load.ts';
import { asTokenError, expiryDays, newTokenPath, presetIds, presets, tokensPath } from './-shared.ts';

// POST /settings/api-tokens: New token's form (`create`) and each card's Revoke (`revoke`, the token's id in
// the address, as the security page's session revoke). 303 back to the page; the enhanced forms ask for JSON
// and get the same address in `redirect`, or the refusal's code in `error`. Core's createToken enforces every
// rule; a new token travels to the list in a flash (identity/flash.ts), never in an address or an answer.
// Each create with the API on spends the account's 'api-token' budget (identity/throttle.ts) before core is
// asked, refused or not: it is what bounds tries at an admin scope's authenticator code, since a wrong code
// here never counts towards the sign-in lockout (current-code.ts).

const Body = type({
  intent: "'create'",
  name: 'string <= 400',
  preset: type.enumerated(...presetIds),
  expires: type.enumerated(...expiryDays),
  'exact?': "'1'",
  // The authenticator code an admin scope needs (core checks it); a closed field sends none.
  'code?': 'string <= 64',
}).or({
  intent: "'revoke'",
  token: 'string.uuid',
});

const wantsJson = (request: Request) => request.headers.get('accept')?.includes('application/json') ?? false;

/** The form's fields: each name's first value, and every ticked scope (readForm keeps only the first of a name). */
async function fields(request: Request): Promise<{ first: Record<string, string>; scopes: string[] }> {
  const data = await request.formData();
  const first: Record<string, string> = {};
  for (const [name, value] of data) if (typeof value === 'string' && !(name in first)) first[name] = value;
  return { first, scopes: data.getAll('scopes').filter((value) => typeof value === 'string') };
}

export async function handleTokensPost(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return forbidden();
  const { session, reply } = await formSession(request);
  if (!session) return reply({ redirect: `/auth/sign-in?redirect=${encodeURIComponent(tokensPath)}` });
  const json = wantsJson(request);
  const refuse = (code: string, back: string, keep: Record<string, string> = {}) => {
    const shownCode = asTokenError(code) ?? 'generic';
    if (json) return Response.json({ error: shownCode }, { status: shownCode === 'rate.limited' ? 429 : 400 });
    return new Response(null, { status: 303, headers: { location: `${back}?${new URLSearchParams({ error: shownCode, ...keep })}` } });
  };
  const { first, scopes } = await fields(request);
  // A revoke form names its token in the address, the one field read from there (the body still wins); the
  // code and every other field come from the body only, so none is ever taken from an address.
  const named = new URL(request.url).searchParams.get('token');
  const body = Body({ ...(named !== null && { token: named }), ...first });
  if (body instanceof type.errors) return refuse('form.invalid', first.intent === 'create' ? newTokenPath : tokensPath);

  if (body.intent === 'revoke') {
    // Revoking works with the API off too: a leaked token must not wait for it to come back on.
    if (!(await revokeToken(session.view.userId, body.token))) return refuse('token.not_found', tokensPath);
    return reply({ redirect: `${tokensPath}?revoked=1` });
  }

  // Without script a refusal reloads the form: it comes back with these choices, never with the code.
  const keep: Record<string, string> = { preset: body.preset, expires: body.expires, ...(body.exact && { exact: '1' }) };
  if (!(await readSetting('api.enabled'))) return refuse('api.disabled', newTokenPath, keep);
  if (!(await attempt('api-token', { id: session.view.userId })).allowed) return refuse('rate.limited', newTokenPath, keep);
  const created = await createToken({
    userId: session.view.userId,
    sessionId: session.sessionId,
    name: body.name,
    // "Choose exactly" sends its boxes and exact=1; otherwise the preset decides, whatever boxes a closed panel held.
    scopes: body.exact ? scopes : presets[body.preset],
    days: Number(body.expires),
    code: body.code,
  });
  if (!created.ok) return refuse(created.reason, newTokenPath, keep);
  await putFlash(session.sessionId, createdFlash, JSON.stringify({ id: created.id, token: created.token }));
  return reply({ redirect: tokensPath });
}
