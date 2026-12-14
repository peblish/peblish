import { type } from 'arktype';

// The claims of a Google ID token, read without checking its signature: only for a token our
// server just received from Google's token endpoint over TLS (OpenID Connect Core 3.1.3.7 lets a
// client skip the signature then), or one we stored from such an exchange.

const Claims = type({
  sub: 'string > 0',
  email: 'string',
  'email_verified?': 'boolean',
  'name?': 'string',
  iss: 'string',
  aud: 'string | string[]',
});
export type GoogleClaims = typeof Claims.infer;

export function idTokenClaims(token: string | null | undefined): GoogleClaims | null {
  const part = token?.split('.')[1];
  if (!part) return null;
  try {
    const claims = Claims(JSON.parse(Buffer.from(part, 'base64url').toString()));
    return claims instanceof type.errors ? null : claims;
  } catch {
    return null;
  }
}

/** The address a stored ID token names, for the security page ("Linked as ..."). */
export const idTokenEmail = (token: string | null | undefined) => idTokenClaims(token)?.email ?? null;
