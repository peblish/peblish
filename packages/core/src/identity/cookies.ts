import { createHmac, timingSafeEqual } from 'node:crypto';
import { localInstance } from '../db/local-instance.ts';
import { db } from '../db/read.ts';
import { derivedKey } from './auth.ts';

// Our own short-lived cookies for the sign-in steps better-auth does not run: the emailed
// challenge (proof.ts), the proven address waiting for its Finish step (pending.ts) and the
// Google round trip (google.ts). Each holds a random id, signed with a key derived from the
// auth secret, so a cookie cannot be made up or moved to another name. httpOnly, SameSite=Lax
// (Google's return is a top-level GET from another site, which Lax lets through), Secure and
// __Secure- prefixed on an https origin, as better-auth's own cookies are.

export type OwnCookie = 'email_challenge' | 'pending_signup' | 'google_state';

async function secure(): Promise<boolean> {
  return (await localInstance(db())).origin.startsWith('https://');
}

async function fullName(name: OwnCookie): Promise<string> {
  return `${(await secure()) ? '__Secure-' : ''}peblish.${name}`;
}

async function signature(name: OwnCookie, value: string): Promise<string> {
  return createHmac('sha256', await derivedKey(`cookie:${name}`))
    .update(value)
    .digest('base64url');
}

/** A Set-Cookie value carrying `value` signed, for `maxAge` seconds. `value` must be cookie-safe (base64url). */
export async function setOwnCookie(name: OwnCookie, value: string, maxAge: number): Promise<string> {
  const attributes = ['Path=/', `Max-Age=${maxAge}`, 'HttpOnly', 'SameSite=Lax', ...((await secure()) ? ['Secure'] : [])];
  return [`${await fullName(name)}=${value}.${await signature(name, value)}`, ...attributes].join('; ');
}

/** A Set-Cookie value that removes the cookie. */
export async function clearOwnCookie(name: OwnCookie): Promise<string> {
  return [`${await fullName(name)}=`, 'Path=/', 'Max-Age=0', 'HttpOnly', 'SameSite=Lax', ...((await secure()) ? ['Secure'] : [])].join(
    '; ',
  );
}

/** The signed value of the cookie in a request's headers, or null when it is missing or its signature is wrong. */
export async function readOwnCookie(headers: Headers, name: OwnCookie): Promise<string | null> {
  const wanted = await fullName(name);
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at).trim() !== wanted) continue;
    const raw = part.slice(at + 1).trim();
    const dot = raw.lastIndexOf('.');
    if (dot < 0) return null;
    const value = raw.slice(0, dot);
    const given = Buffer.from(raw.slice(dot + 1));
    const expected = Buffer.from(await signature(name, value));
    return given.length === expected.length && timingSafeEqual(given, expected) ? value : null;
  }
  return null;
}
