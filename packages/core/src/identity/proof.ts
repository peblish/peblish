import { Email } from '@peblish/schema/identity';
import { type } from 'arktype';
import { eq } from 'drizzle-orm';
import { db } from '../db/read.ts';
import { authVerification } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';
import { logLine } from '../log-line.ts';
import { registrationSettings } from '../registration/settings.ts';
import { lockRow, putRow, randomId, sameHash, secretHash, sixDigits, typedCode } from './codes.ts';
import { clearOwnCookie, readOwnCookie, setOwnCookie } from './cookies.ts';
import { localHandles, loginEmail } from './handles.ts';
import { sendMail } from './mail.ts';
import { AdminsBusy } from './last-admin.ts';
import { settleProof, userByEmail, type Proven } from './proven.ts';
import { addressKey, attempt, spent } from './throttle.ts';

// Signing in or up with an emailed proof (B, email first). One challenge per request: a row in
// better-auth's verification table under a random id, holding HMACs of a 6-digit code and of a
// link secret, for 15 minutes. Either proves it once: the code only in the browser that asked
// (the signed email_challenge cookie names the row), the link in any browser (its token is
// <id>.<secret>; the link's page signs in only on a POST, since mail scanners open links). Five
// wrong codes end it.
//
// Asking answers the same for an address with an account, one without, and a handle that
// matches no one: a challenge row and a cookie every time, the mail composed and sent detached,
// so neither the reply nor its timing tells them apart. Member or new is decided when the proof
// is checked (proven.ts). For the same reason the budgets that answer rate.limited count only what
// was typed, the client address and the challenge; those per resolved address are silent
// (throttle.ts): past them a request stores an unprovable challenge and mails nothing, and a code
// reads as wrong.

export const CHALLENGE_SECONDS = 15 * 60;
const MAX_WRONG = 5;
/** The longest input taken: an address's own limit. A longer one would make a throttle key too large for its index. */
const MAX_INPUT = 320;
/** The page an emailed link opens; it confirms with a POST to proveByLink. */
export const emailLinkPath = '/auth/email';

const Challenge = type({
  codeHash: 'string',
  linkHash: 'string',
  /** What was typed (an address or a handle), for the check page. */
  input: 'string',
  purpose: "'sign-in' | 'sign-up'",
  /** The address the mail went to; null for a handle that matches no one (no mail, nothing to prove). */
  email: 'string | null',
  invite: 'string | null',
  redirect: 'string | null',
  wrong: 'number',
});
type Challenge = typeof Challenge.infer;

const identifier = (id: string) => `peblish-proof:${id}`;
const codeHash = (id: string, code: string) => secretHash('email-proof-code', `${id}:${code}`);
const linkHash = (id: string, secret: string) => secretHash('email-proof-link', `${id}:${secret}`);

export type ProofRequest = {
  /** The one field: an address, or on sign in also a handle (name, @name, @name@host). */
  input: string;
  ip: string | null;
  /** sign-up takes an address only; both sign in an account that uses it and start a sign-up otherwise. */
  purpose: 'sign-in' | 'sign-up';
  /** The invite code the sign-up page carried, kept for the Finish step. */
  invite?: string | null;
  /** Where to go once signed in (the caller checks it with safeRedirect). */
  redirect?: string | null;
};

/**
 * Starts an emailed proof. `cookies`: the email_challenge cookie (15 minutes). Refuses only an
 * input that is no address (on sign-up, or empty) and a spent budget, alike for every input.
 */
export async function requestEmailProof(
  request: ProofRequest,
): Promise<{ ok: true; cookies: string[] } | { ok: false; reason: 'email.invalid' | 'rate.limited' }> {
  const input = request.input.trim();
  if (!input || input.length > MAX_INPUT || (request.purpose === 'sign-up' && !Email.allows(input)))
    return { ok: false, reason: 'email.invalid' };
  const typed = request.ip ? `${input} ${addressKey(request.ip)}` : input;
  if (!(await attempt('proof-request', { ip: request.ip, id: typed })).allowed) return { ok: false, reason: 'rate.limited' };
  // The site-wide cap counts every request that got this far, mail or not, so it answers alike too.
  if (!(await attempt('proof-mail', { id: 'site' })).allowed) return { ok: false, reason: 'rate.limited' };
  const resolved = await loginEmail(input);
  const address = resolved && Email.allows(resolved) ? resolved : null;
  // Silent: past the address's budget the challenge is stored all the same, but unprovable and unmailed.
  const within = (await attempt('proof-address', { id: address ?? input })).allowed;
  const email = within ? address : null;

  const id = randomId();
  const code = sixDigits();
  const secret = randomId();
  const challenge: Challenge = {
    codeHash: await codeHash(id, code),
    linkHash: await linkHash(id, secret),
    input,
    purpose: request.purpose,
    email,
    invite: request.invite?.trim() || null,
    redirect: request.redirect ?? null,
    wrong: 0,
  };
  await writer().transaction((tx) => putRow(tx, identifier(id), challenge, CHALLENGE_SECONDS));
  if (email)
    void mailProof(email, code, `${id}.${secret}`).catch((error: unknown) => console.error(logLine(['sign-in mail failed:', error])));
  return { ok: true, cookies: [await setOwnCookie('email_challenge', id, CHALLENGE_SECONDS)] };
}

/**
 * The mail for a challenge, by what the address is now: sign in, or create an account. A new address while sign-up
 * is off gets no mail (Andrew, 2026-12-13); the reply was already the same, so nothing tells the two apart.
 * Past the address's wrong-code budget (proof-wrong) it carries only the link, since no code would be taken.
 */
async function mailProof(email: string, code: string, token: string): Promise<void> {
  const { origin, host } = await localHandles();
  const link = new URL(`${emailLinkPath}?token=${encodeURIComponent(token)}`, origin).href;
  const member = (await userByEmail(db(), email)) !== null;
  if (!member && !(await registrationSettings(db())).enabled) return;
  const orCode = (await spent('proof-wrong', email))
    ? 'Too many wrong codes were entered for this address today, so use the link: a code would not be taken.'
    : `Or enter this code where you asked for it:\n${code}`;
  const message = member
    ? {
        subject: `Sign in to ${host}`,
        text: `Sign in to ${host} with this link. It works once, for 15 minutes:\n${link}\n\n${orCode}\n\nIf you did not ask, ignore this email. Nobody can sign in without the link or the code.\n`,
      }
    : {
        subject: `Create your ${host} account`,
        text: `Confirm this address to create your ${host} account. The link works once, for 15 minutes:\n${link}\n\n${orCode}\n\nNext you choose your @handle.\n\nIf you did not ask, ignore this email. No account is made.\n`,
      };
  await sendMail({ to: email, ...message }, host);
}

/** What the check page shows of this browser's challenge: what was typed, and why. Null when there is none live. */
export async function readEmailChallenge(headers: Headers): Promise<{ input: string; purpose: Challenge['purpose'] } | null> {
  const id = await readOwnCookie(headers, 'email_challenge');
  if (!id) return null;
  const [row] = await db()
    .select({ value: authVerification.value, expiresAt: authVerification.expiresAt })
    .from(authVerification)
    .where(eq(authVerification.identifier, identifier(id)));
  if (!row || row.expiresAt <= new Date()) return null;
  const { input, purpose } = Challenge.assert(JSON.parse(row.value));
  return { input, purpose };
}

export type ProofRefusal = {
  kind: 'refused';
  /** admin.busy: claiming an unverified admin's address waited too long for the admins lock (pre-claim.ts); nothing was spent, so try again. */
  reason: 'code.invalid' | 'code.expired' | 'link.expired' | 'rate.limited' | 'admin.busy';
  cookies: string[];
};

/**
 * Checks a typed code against this browser's challenge. Right: the challenge is used up and the
 * address settled (proven.ts); wrong: counted, and the fifth wrong code ends the challenge. Past
 * the address's wrong-code budget for the day (proof-wrong) every code is wrong, right ones too.
 */
export async function proveByCode({
  headers,
  code,
  ip,
}: {
  headers: Headers;
  code: string;
  ip: string | null;
}): Promise<Proven | ProofRefusal> {
  const cleared = [await clearOwnCookie('email_challenge')];
  const id = await readOwnCookie(headers, 'email_challenge');
  if (!id) return { kind: 'refused', reason: 'code.expired', cookies: cleared };
  const [stored] = await db()
    .select({ value: authVerification.value })
    .from(authVerification)
    .where(eq(authVerification.identifier, identifier(id)));
  if (!(await attempt('proof-check', { ip, id })).allowed) return { kind: 'refused', reason: 'rate.limited', cookies: [] };
  const seen = stored ? Challenge.assert(JSON.parse(stored.value)) : null;
  // Silent, per address, so new challenges do not buy more guesses over the day; a right code is refunded below.
  const guess = seen && (await attempt('proof-wrong', { id: seen.email ?? seen.input }));
  const expected = await codeHash(id, typedCode(code));
  const outcome = await settling(() =>
    writer().transaction(async (tx): Promise<Proven | ProofRefusal> => {
      const row = await lockRow(tx, identifier(id));
      if (!row) return { kind: 'refused', reason: 'code.expired', cookies: cleared };
      const challenge = Challenge.assert(row.value);
      if (!challenge.email || !guess?.allowed || !sameHash(challenge.codeHash, expected)) {
        const wrong = challenge.wrong + 1;
        if (wrong >= MAX_WRONG) await tx.delete(authVerification).where(eq(authVerification.id, row.id));
        else
          await tx
            .update(authVerification)
            .set({ value: JSON.stringify({ ...challenge, wrong }) })
            .where(eq(authVerification.id, row.id));
        return { kind: 'refused', reason: 'code.invalid', cookies: wrong >= MAX_WRONG ? cleared : [] };
      }
      await tx.delete(authVerification).where(eq(authVerification.id, row.id));
      const proven = await settleProof(tx, { ...proofOf(challenge), email: challenge.email });
      return { ...proven, cookies: [...cleared, ...proven.cookies] };
    }),
  );
  if (outcome.kind !== 'refused') await guess?.refund();
  return outcome;
}

/**
 * Checks an emailed link's token (from the link page's POST, in whichever browser opened it).
 * Unknown, used, expired or forged tokens are all link.expired.
 */
/** A proof's transaction, with a busy admins lock (pre-claim.ts) answered as admin.busy: it rolled back, so the code or link is still good. */
async function settling(run: () => Promise<Proven | ProofRefusal>): Promise<Proven | ProofRefusal> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AdminsBusy) return { kind: 'refused', reason: 'admin.busy', cookies: [] };
    throw error;
  }
}

export async function proveByLink({ token, ip }: { token: string; ip: string | null }): Promise<Proven | ProofRefusal> {
  if (!(await attempt('proof-check', { ip })).allowed) return { kind: 'refused', reason: 'rate.limited', cookies: [] };
  const [id = '', secret = ''] = token.trim().split('.');
  const expired: ProofRefusal = { kind: 'refused', reason: 'link.expired', cookies: [] };
  if (!id || !secret) return expired;
  const expected = await linkHash(id, secret);
  return settling(() =>
    writer().transaction(async (tx): Promise<Proven | ProofRefusal> => {
      const row = await lockRow(tx, identifier(id));
      if (!row) return expired;
      const challenge = Challenge.assert(row.value);
      if (!challenge.email || !sameHash(challenge.linkHash, expected)) return expired;
      await tx.delete(authVerification).where(eq(authVerification.id, row.id));
      return settleProof(tx, { ...proofOf(challenge), email: challenge.email });
    }),
  );
}

const proofOf = (challenge: Challenge) => ({ via: 'email' as const, google: null, invite: challenge.invite, redirect: challenge.redirect });
