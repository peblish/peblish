import { createHash } from 'node:crypto';

// The API's own limits, in memory per process (one web replica): request budgets in fixed
// five-minute windows, handler slots of the API's own (apart from the page renders'; those for
// operations that fetch from other servers apart again), and a bound on token lookups. Action
// budgets (comments, reports, ...) are core's Postgres throttles, shared with the web forms.
//
// A request with a valid token counts against its owner's account, so every token of one account
// draws on one budget and one share of the handler slots, and never against its address, so
// other callers behind the same address (or the same proxy, when PEBLISH_TRUSTED_PROXY is wrong)
// cannot spend it once the token has been seen valid. Requests without a valid token (the
// tokenless operations, failed authentication) count against the client's address, and so does
// the lookup of a bearer value not seen valid lately, given back when it proves valid. A write (any
// method but GET and HEAD) also counts against its account's write budget: member writes federate, and
// the website bounds only some of them with action budgets of its own.

export const budgets = {
  account: { limit: 300, windowSeconds: 300 },
  write: { limit: 120, windowSeconds: 300 },
  address: { limit: 60, windowSeconds: 300 },
} as const;
export type BudgetKind = keyof typeof budgets;

/**
 * Handler slots: `running` handlers at once, `queued` more waiting up to `waitMs`. One caller (an
 * account, or an address for requests without a valid token) has at most `perCaller` requests
 * past authentication at once, from the start of the body read to the end of the handler, so it
 * never holds more than that share of the body reads, the line or the slots.
 */
export const cap = { running: 4, queued: 16, waitMs: 2000, perCaller: 2 } as const;

/**
 * Handler slots for the requests that fetch from other servers (`outbound`: a link preview, a
 * resolve), apart from `cap`'s, so a slow remote host delays only them: `running` at once, `queued`
 * more waiting up to `waitMs`, and at most `perCaller` of them running or waiting for one caller.
 */
export const outboundCap = { running: 2, queued: 4, waitMs: 2000, perCaller: 1 } as const;

/** The slot pools: `outbound` for requests that fetch from other servers, `main` for the rest (whose `perCaller` is the caller's share already). */
const pools = { main: cap, outbound: outboundCap } as const;
export type SlotPool = keyof typeof pools;

/**
 * Lookups of a bearer value not seen valid in the last `rememberMs`: `running` at once, at most
 * `perAddress` of them for one address, apart from the handler slots and with no queue. A value
 * seen valid skips the bound and the address charge but is still looked up: the record only
 * says which lookups may skip them, never who the caller is.
 */
export const lookups = { running: 4, perAddress: 2, rememberMs: 10 * 60_000 } as const;

/** Request bodies being read at once, site-wide; past that a request with a body is answered busy. */
export const bodyReads = 16;

/** How long the api.enabled switch is trusted before it is read again. */
export const SWITCH_TTL_MS = 5000;

/** The most keys each in-memory record holds (the accounts' budget windows, the addresses', tokens seen valid). */
export const maxKeys = 10_000;

type Window = { start: number; used: number };
type Pool = {
  running: number;
  queue: (() => void)[];
  /** Slots held or waited for, per caller; a caller at none is deleted. */
  holders: Map<string, number>;
};
type State = {
  /**
   * Budget windows, most recent last: the accounts' (account and write) apart from the addresses',
   * so that however many addresses call, none pushes an account's window out of the record.
   */
  windows: { account: Map<string, Window>; address: Map<string, Window> };
  pools: Record<SlotPool, Pool>;
  /** Handlers running or waiting, per caller; a caller at none is deleted. */
  callers: Map<string, number>;
  lookups: number;
  /** Lookups running, per address; an address at none is deleted. */
  lookupsBy: Map<string, number>;
  bodyReads: number;
  /** Hashes of bearer values seen valid, with when the record ends; oldest first. */
  valid: Map<string, number>;
  enabled?: { value: Promise<boolean>; until: number };
};

// On globalThis because the web build can hold two copies of a module.
const holder = globalThis as { __peblishApiLimits?: State };
const state = (): State =>
  (holder.__peblishApiLimits ??= {
    windows: { account: new Map(), address: new Map() },
    pools: { main: { running: 0, queue: [], holders: new Map() }, outbound: { running: 0, queue: [], holders: new Map() } },
    callers: new Map(),
    lookups: 0,
    lookupsBy: new Map(),
    bodyReads: 0,
    valid: new Map(),
  });

/** Forgets every window and waiter (tests). */
export function resetLimits(): void {
  delete holder.__peblishApiLimits;
}

/** Where a budget stands after a request, for the RateLimit headers. */
export type BudgetState = { kind: BudgetKind; allowed: boolean; remaining: number; resetSeconds: number };

/** The record that holds `kind`'s windows. */
const windowsOf = (kind: BudgetKind) => state().windows[kind === 'address' ? 'address' : 'account'];

function windowOf(kind: BudgetKind, key: string, now: number): Window {
  const windows = windowsOf(kind);
  const { windowSeconds } = budgets[kind];
  const current = windows.get(key);
  const window = current && now - current.start < windowSeconds * 1000 ? current : { start: now, used: 0 };
  // Most recent last, so past the cap the oldest key is forgotten (which only loosens its count).
  windows.delete(key);
  windows.set(key, window);
  if (windows.size > maxKeys) windows.delete(windows.keys().next().value!);
  return window;
}

function stateOf(kind: BudgetKind, window: Window, now: number): BudgetState {
  const { limit, windowSeconds } = budgets[kind];
  return {
    kind,
    allowed: window.used <= limit,
    remaining: Math.max(0, limit - window.used),
    resetSeconds: Math.max(1, Math.ceil((window.start + windowSeconds * 1000 - now) / 1000)),
  };
}

/** Counts one request against `key`; a refused one counts too, so hammering stays refused. */
export function spend(kind: BudgetKind, key: string, now = Date.now()): BudgetState {
  const window = windowOf(kind, `${kind}:${key}`, now);
  window.used += 1;
  return stateOf(kind, window, now);
}

/** Gives back one request counted against `key` in its current window; nothing once the window has turned. */
export function refund(kind: BudgetKind, key: string, now = Date.now()): void {
  const window = windowsOf(kind).get(`${kind}:${key}`);
  if (window && now - window.start < budgets[kind].windowSeconds * 1000 && window.used > 0) window.used -= 1;
}

/** Where `key` stands without counting (a preflight, a disabled API). */
export function peek(kind: BudgetKind, key: string, now = Date.now()): BudgetState {
  const window = windowsOf(kind).get(`${kind}:${key}`);
  const live = window && now - window.start < budgets[kind].windowSeconds * 1000 ? window : { start: now, used: 0 };
  return { ...stateOf(kind, live, now), allowed: true };
}

/** Adds `by` to `key`'s count in `counts`, deleting it at none. */
function count(counts: Map<string, number>, key: string, by: number): void {
  const next = (counts.get(key) ?? 0) + by;
  if (next > 0) counts.set(key, next);
  else counts.delete(key);
}

/** Runs `release` once however often it is called. */
function once(release: () => void): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    release();
  };
}

/**
 * One of `caller`'s `cap.perCaller` places, held from the start of the body read until its
 * handler ends. Null when the caller holds them all. The caller releases it in a finally.
 */
export function callerShare(caller: string): (() => void) | null {
  const { callers } = state();
  if ((callers.get(caller) ?? 0) >= cap.perCaller) return null;
  count(callers, caller, 1);
  return once(() => count(callers, caller, -1));
}

/** One of the `bodyReads` places for reading a request body, null when none is free. Released in a finally. */
export function bodyRead(): (() => void) | null {
  const s = state();
  if (s.bodyReads >= bodyReads) return null;
  s.bodyReads += 1;
  return once(() => (s.bodyReads -= 1));
}

/**
 * A handler slot from `pool`, for a request holding `caller`'s share: at once while fewer than the
 * pool's `running` run, else after waiting in line up to its `waitMs`. Null when the line is full,
 * the wait ran out, or the caller already holds or waits for the pool's `perCaller`. The caller
 * releases the slot in a finally; a slot that never came gives its place back itself.
 */
export async function acquireSlot(pool: SlotPool, caller: string): Promise<(() => void) | null> {
  const limits = pools[pool];
  const s = state().pools[pool];
  if ((s.holders.get(caller) ?? 0) >= limits.perCaller) return null;
  if (s.running >= limits.running && s.queue.length >= limits.queued) return null;
  count(s.holders, caller, 1);
  const leave = once(() => count(s.holders, caller, -1));
  const release = once(() => {
    leave();
    const next = s.queue.shift();
    if (next) next();
    else s.running -= 1;
  });
  if (s.running < limits.running) {
    s.running += 1;
    return release;
  }
  return new Promise((resolve) => {
    // A slot handed over keeps `running` as it is: the releasing request's place passes to this one.
    const take = () => {
      clearTimeout(timer);
      resolve(release);
    };
    const timer = setTimeout(() => {
      const index = s.queue.indexOf(take);
      if (index >= 0) s.queue.splice(index, 1);
      leave();
      resolve(null);
    }, limits.waitMs);
    s.queue.push(take);
  });
}

// Keyed by a hash, so the record never holds a bearer value itself.
const hashOf = (bearer: string) => createHash('sha256').update(bearer).digest('base64url');

/** Whether `bearer` was seen valid within `lookups.rememberMs`; an expired record is forgotten. */
export function seenValid(bearer: string, now = Date.now()): boolean {
  const { valid } = state();
  const hash = hashOf(bearer);
  const until = valid.get(hash);
  if (until !== undefined && until > now) return true;
  if (until !== undefined) valid.delete(hash);
  return false;
}

/**
 * A permit to look up a bearer value not seen valid, for a request from `address`: one of
 * `lookups.running`, and of `lookups.perAddress` for that address. Null when none is free. The
 * caller releases it in a finally.
 */
export function lookupPermit(address: string): (() => void) | null {
  const s = state();
  if (s.lookups >= lookups.running || (s.lookupsBy.get(address) ?? 0) >= lookups.perAddress) return null;
  s.lookups += 1;
  count(s.lookupsBy, address, 1);
  return once(() => {
    s.lookups -= 1;
    count(s.lookupsBy, address, -1);
  });
}

/** Records what the lookup of `bearer` found: valid for `lookups.rememberMs`, or forgotten at once. */
export function recordLookup(bearer: string, valid: boolean, now = Date.now()): void {
  const { valid: record } = state();
  const hash = hashOf(bearer);
  record.delete(hash);
  if (!valid) return;
  record.set(hash, now + lookups.rememberMs);
  if (record.size > maxKeys) record.delete(record.keys().next().value!);
}

/** The api.enabled switch, read through `read` at most once per SWITCH_TTL_MS; a failed read is not kept. */
export function apiEnabled(read: () => Promise<boolean>, now = Date.now()): Promise<boolean> {
  const s = state();
  if (s.enabled && s.enabled.until > now) return s.enabled.value;
  const value = read();
  const entry = { value, until: now + SWITCH_TTL_MS };
  s.enabled = entry;
  value.catch(() => {
    if (s.enabled === entry) delete s.enabled;
  });
  return value;
}
