import { isIPv4, isIPv6 } from 'node:net';
import { and, eq, sql } from 'drizzle-orm';
import { writer } from '../db/write.ts';
import { throttles } from './tables.ts';

// A small limiter in Postgres, so every web process shares the counts. Each scope has a
// budget per client address and per identifier: at most `max` attempts in a fixed window
// of `seconds`, counted atomically per key. A refused attempt counts too, so hammering keeps
// the key refused until its window ends. Handlers that should count only failures (a wrong
// password) refund the attempt when it succeeds.

export type Budget = { max: number; seconds: number };

export type Scope =
  | 'sign-in'
  | 'sign-in-account'
  | 'password'
  | 'reset-mail'
  | 'invite-code'
  | 'verify-mail'
  | 'link-preview'
  | 'comment'
  | 'resolve'
  | 'report'
  | 'community-create'
  | 'api-token'
  | 'admin-role'
  | 'proof-request'
  | 'proof-address'
  | 'proof-mail'
  | 'proof-check'
  | 'proof-wrong'
  | 'google-start'
  | 'action-code'
  | 'action-check';

const minutes = (count: number) => count * 60;

/** The beta's budgets (deploy/README.md lists them). */
export const budgets: Record<Scope, { ip?: Budget; id?: Budget }> = {
  /*
   * Signing in with a password (sign-in.ts), like the emailed sign-in below: the visible budget counts what was
   * typed and the client address, never the account a handle resolves to; the account's own is silent.
   * Successes are refunded from both.
   */
  /** Visible: per client address, and per what was typed from that client address. */
  'sign-in': { ip: { max: 10, seconds: minutes(15) }, id: { max: 5, seconds: minutes(15) } },
  /**
   * Silent, per address signed in to (or what was typed, when it names no one): past it every password reads as
   * wrong, the right one too, at a wrong password's cost.
   */
  'sign-in-account': { id: { max: 5, seconds: minutes(15) } },
  /** Signed in, typing the password again (change it, two-factor on or off, delete the account); successes are refunded. */
  password: { ip: { max: 10, seconds: minutes(15) }, id: { max: 5, seconds: minutes(15) } },
  /** Reset mail, every request, whether or not an account uses the address. */
  'reset-mail': { ip: { max: 10, seconds: minutes(60) }, id: { max: 3, seconds: minutes(60) } },
  /** Invite codes that match no invite (sign-up, the invite page); known codes are refunded. */
  'invite-code': { ip: { max: 10, seconds: minutes(60) } },
  /** Another email verification link for the same account. */
  'verify-mail': { id: { max: 1, seconds: 60 } },
  /** A link preview makes the server fetch an address a person chose, so it is counted per address and per account before the fetch. */
  'link-preview': { ip: { max: 30, seconds: minutes(10) }, id: { max: 20, seconds: minutes(10) } },
  /** A comment form post (reply, edit or delete), per account. */
  comment: { id: { max: 30, seconds: minutes(10) } },
  /** Looking up a remote handle or URL (lane DISC): one lookup is up to 12 fetches, so it is counted per address and per account before them. */
  resolve: { ip: { max: 20, seconds: minutes(10) }, id: { max: 10, seconds: minutes(10) } },
  /** A report form post (lane REP), per address and per account. */
  report: { ip: { max: 60, seconds: minutes(10) }, id: { max: 30, seconds: minutes(10) } },
  /**
   * A community create form post by a local person who is not a site admin, per account, refused
   * or not, counted before the policy and the signing key (communities/create.ts); never refunded.
   */
  'community-create': { id: { max: 10, seconds: minutes(60) } },
  /** Making an API token, per account, refused or not, counted by the settings form before createToken; never refunded. */
  'api-token': { id: { max: 10, seconds: minutes(60) } },
  /** Making or removing an admin, per acting account, refused or not (the Admins tab): bounds tries at its authenticator code. */
  'admin-role': { id: { max: 10, seconds: minutes(60) } },
  /*
   * The emailed sign-in (proof.ts). A visible budget (one that answers rate.limited) is keyed only on what was
   * typed, the client address and the challenge, never on the account a handle resolves to: otherwise spending a
   * handle's budget and then guessing addresses would tell which address is that handle's. Budgets per resolved
   * address are silent: past them the reply is the same, and nothing is mailed or provable.
   */
  /** Asking for a code and link, visible: per client address, and per what was typed from that client address. */
  'proof-request': { ip: { max: 20, seconds: minutes(60) }, id: { max: 5, seconds: minutes(15) } },
  /**
   * Asking, silent, per address mailed (or handle typed, when it names no one): past it the challenge is stored
   * unprovable and no mail goes. Anyone can spend it, and a member without a password then waits out its 15
   * minutes (or uses Google).
   */
  'proof-address': { id: { max: 5, seconds: minutes(15) } },
  /** Site-wide hourly cap on sign-in mail (one key, 'site'): any visitor can make the instance mail any address. */
  'proof-mail': { id: { max: 200, seconds: minutes(60) } },
  /** Typing an emailed sign-in code, visible: per client address and per challenge (5 wrong codes also end a challenge). */
  'proof-check': { ip: { max: 30, seconds: minutes(15) }, id: { max: 10, seconds: minutes(15) } },
  /**
   * Wrong emailed codes, silent, per address over a day (right codes are refunded): past it every code for the
   * address reads as wrong, the link still works, and new mails carry only the link.
   */
  'proof-wrong': { id: { max: 30, seconds: minutes(24 * 60) } },
  /** Starting Google sign-in or linking, per address, and per account when linking. */
  'google-start': { ip: { max: 20, seconds: minutes(15) }, id: { max: 10, seconds: minutes(15) } },
  /** Mailing a member an action code (action-code.ts), per address and per account. */
  'action-code': { ip: { max: 10, seconds: minutes(60) }, id: { max: 5, seconds: minutes(15) } },
  /** Typing an action code, per address and per account (5 wrong codes also end the code). */
  'action-check': { ip: { max: 30, seconds: minutes(15) }, id: { max: 10, seconds: minutes(15) } },
};

/** An address as its key: IPv4 as is (also when mapped into IPv6), IPv6 by its /64, one subscriber's block. */
export function addressKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped && isIPv4(mapped)) return mapped;
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}

/** One counted attempt: allowed when every key was within its budget; refund() takes it back. */
export type Attempt = { allowed: boolean; refund(): Promise<void> };

/** Scopes whose budget the caller reads from a site setting (the post limit, posts/limit.ts) rather than from `budgets`. */
export type SetScope = 'post' | 'post-wait';

type Counted = { scope: Scope | SetScope; key: string; windowStart: Date };

/**
 * One more attempt for `key`: a new window once the stored one has run its length, otherwise one
 * more in it. Says the count in the window and the whole seconds left in it, by the database's clock.
 */
async function count(scope: Scope | SetScope, key: string, budget: Budget) {
  // Windows start on a whole millisecond, so refund() can name one by the Date it got back.
  const now = sql`date_trunc('milliseconds', now())`;
  const expired = sql`${throttles.windowStart} <= now() - make_interval(secs => ${budget.seconds})`;
  const [row] = await writer()
    .insert(throttles)
    .values({ scope, key, windowStart: now, count: 1 })
    .onConflictDoUpdate({
      target: [throttles.scope, throttles.key],
      set: {
        count: sql`case when ${expired} then 1 else ${throttles.count} + 1 end`,
        windowStart: sql`case when ${expired} then ${now} else ${throttles.windowStart} end`,
      },
    })
    .returning({
      count: throttles.count,
      windowStart: throttles.windowStart,
      secondsLeft: sql<number>`greatest(ceil(extract(epoch from ${throttles.windowStart} + make_interval(secs => ${budget.seconds}) - now())), 0)::int`,
    });
  if (!row) throw new Error('throttle upsert returned nothing');
  return row;
}

/** Takes each attempt back from its window; with `dropEmpty`, a window left with no attempt goes, so the next one starts its own. */
async function refund(counted: readonly Counted[], dropEmpty = false) {
  for (const { scope, key, windowStart } of counted) {
    const same = and(eq(throttles.scope, scope), eq(throttles.key, key), eq(throttles.windowStart, windowStart));
    await writer()
      .update(throttles)
      .set({ count: sql`greatest(${throttles.count} - 1, 0)` })
      .where(same);
    if (dropEmpty)
      await writer()
        .delete(throttles)
        .where(and(same, eq(throttles.count, 0)));
  }
}

/**
 * Counts one attempt in `scope` against the client address and the identifier, each when
 * given and when the scope has a budget for it. Identifiers are compared trimmed and in
 * lower case.
 */
export async function attempt(scope: Scope, keys: { ip?: string | null; id?: string | null }): Promise<Attempt> {
  const counted: Counted[] = [];
  let allowed = true;
  for (const kind of ['ip', 'id'] as const) {
    const budget = budgets[scope][kind];
    const value = keys[kind]?.trim();
    if (!budget || !value) continue;
    const key = kind === 'ip' ? `ip:${addressKey(value)}` : `id:${value.toLowerCase()}`;
    const row = await count(scope, key, budget);
    counted.push({ scope, key, windowStart: row.windowStart });
    if (row.count > budget.max) allowed = false;
  }
  return { allowed, refund: () => refund(counted) };
}

/**
 * Counts one attempt by an identifier against a budget the caller supplies, and says how many
 * seconds are left in the window: when refused, how long until the next attempt can pass. A refund
 * that leaves the window empty removes it, so a wait is timed from the next attempt that counts.
 */
export async function attemptWithin(scope: SetScope, id: string, budget: Budget): Promise<Attempt & { secondsLeft: number }> {
  const key = `id:${id.trim().toLowerCase()}`;
  const row = await count(scope, key, budget);
  return {
    allowed: row.count <= budget.max,
    secondsLeft: row.secondsLeft,
    refund: () => refund([{ scope, key, windowStart: row.windowStart }], true),
  };
}

/** Whether `id`'s budget in `scope` is used up (the next attempt would be refused), without counting one. */
export async function spent(scope: Scope, id: string): Promise<boolean> {
  const budget = budgets[scope].id;
  if (!budget) return false;
  const [row] = await writer()
    .select({ count: throttles.count })
    .from(throttles)
    .where(
      and(
        eq(throttles.scope, scope),
        eq(throttles.key, `id:${id.trim().toLowerCase()}`),
        sql`${throttles.windowStart} > now() - make_interval(secs => ${budget.seconds})`,
      ),
    );
  return row !== undefined && row.count >= budget.max;
}
