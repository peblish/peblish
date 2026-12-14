import { randomBytes } from 'node:crypto';
import type { Uuid } from '@peblish/schema/ids';
import { PASSWORD_MAX } from '@peblish/schema/identity';
import { auth, authErrorCode } from './auth.ts';
import { loginEmail } from './handles.ts';
import type { SignInRefusal } from './sign-in-plugin.ts';
import { addressKey, attempt } from './throttle.ts';

export type { SignInRefusal } from './sign-in-plugin.ts';

export type SignedIn = {
  ok: true;
  /** Set-Cookie values: the session cookie, or for two-factor the challenge cookie (and the session cookie cleared). */
  cookies: string[];
  /** The account has two-factor on: send the person to /auth/two-factor, which finishes the sign-in. */
  twoFactor: boolean;
};

const refusals: ReadonlySet<string> = new Set<SignInRefusal>(['target.not_found', 'target.deleted']);
const isRefusal = (code: string | undefined): code is SignInRefusal => code !== undefined && refusals.has(code);

/**
 * Signs `userId` in after a proof that was not a password (an emailed code or link, Google, a
 * passwordless sign-up), through the server-only endpoint of sign-in-plugin.ts. `headers` are the
 * browser's (forwardedHeaders): the session records their device and address. Refuses the
 * accounts a password sign-in cannot reach (signInState).
 */
export async function completeSignIn(userId: Uuid, headers: Headers): Promise<SignedIn | { ok: false; reason: SignInRefusal }> {
  try {
    const { headers: answer, response } = await (await auth()).api.completeSignIn({ body: { userId }, headers, returnHeaders: true });
    return { ok: true, cookies: answer.getSetCookie(), twoFactor: response.twoFactor };
  } catch (error) {
    const code = authErrorCode(error);
    if (isRefusal(code)) return { ok: false, reason: code };
    throw error;
  }
}

/** No address is longer; a longer identifier would make a throttle key too large for its index. */
const MAX_IDENTIFIER = 320;

export type PasswordRefusal = 'credentials.invalid' | 'rate.limited';

/**
 * Signs in with an address or handle and a password (the password page); `headers` as for completeSignIn. Like the
 * emailed sign-in (proof.ts), the reply never tells whose address a handle is: the budget that answers rate.limited
 * counts what was typed from this client address and the client address, never the account a handle resolves to.
 * The account's own budget (sign-in-account) is silent: past it every password reads as wrong, the right one too.
 * A success refunds both.
 */
export async function signInWithPassword({
  identifier,
  password,
  ip,
  headers,
}: {
  identifier: string;
  password: string;
  ip: string | null;
  headers: Headers;
}): Promise<SignedIn | { ok: false; reason: PasswordRefusal }> {
  const wrong = { ok: false, reason: 'credentials.invalid' } as const;
  const typed = identifier.trim();
  // An over-long password is refused unhashed on every path, as better-auth refuses it, so its cost tells nothing.
  if (typed.length > MAX_IDENTIFIER || password.length > PASSWORD_MAX) return wrong;
  const visible = await attempt('sign-in', { ip, id: ip ? `${typed} ${addressKey(ip)}` : typed });
  if (!visible.allowed) return { ok: false, reason: 'rate.limited' };
  const email = await loginEmail(typed);
  const account = await attempt('sign-in-account', { id: email ?? typed });
  const instance = await auth();
  // Every wrong answer from here costs one scrypt run, the one better-auth spends on an address with no account.
  const refuse = async () => {
    await (await instance.$context).password.hash(password);
    return wrong;
  };
  if (!email) return refuse();
  // Past the account's budget the typed password is not checked, yet better-auth still looks the account up and
  // checks a random stand-in, so this refusal costs what any other does. Were the stand-in ever to match, its session
  // is not handed out.
  const locked = !account.allowed;
  try {
    const { headers: answer, response } = await instance.api.signInEmail({
      body: { email, password: locked ? randomBytes(24).toString('base64url') : password, rememberMe: true },
      headers,
      returnHeaders: true,
    });
    if (locked) return wrong;
    await visible.refund();
    await account.refund();
    return { ok: true, cookies: answer.getSetCookie(), twoFactor: 'twoFactorRedirect' in response && response.twoFactorRedirect === true };
  } catch (error) {
    const code = authErrorCode(error);
    if (code === undefined) throw error;
    // better-auth refuses an address its own check rejects before any hashing.
    return code === 'INVALID_EMAIL' ? refuse() : wrong;
  }
}
