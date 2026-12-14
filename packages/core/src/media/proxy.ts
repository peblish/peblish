import { BlockedDestinationError, FetchTimeoutError, safeFetch, type SafeFetchInit, type SafeResponse } from '../net/fetch.ts';
import { createClientSlots, createSlots, type ClientSlots, type Slots } from './slots.ts';
import { smallRendition } from './small.ts';
import { sniffRaster, type RasterType } from './sniff.ts';

// The fetch behind the remote-media proxy route: one image, held in memory for the length of
// one response and never stored. Decision 5 is why it exists (viewers never talk to remote
// hosts), so what it sends upstream is fixed here: no viewer header of any kind.

export const proxyLimits = {
  /** A phone photo posted to a Lemmy instance is the usual large one; pict-rs keeps uploads at or under 10 MB. */
  bytes: 10 * 1024 * 1024,
  /** A small avatar (proxy-url.ts, the avatar mark): a 96px copy is a few KiB, and an original this large shows the initial instead. */
  avatarBytes: 256 * 1024,
  redirects: 3,
  timeoutMs: 15_000,
  /**
   * Upstream fetches at once in this process, and how many more may wait for a turn. The signed
   * URL of a page's image is public, so anyone can ask for it again and again: each fetch holds up
   * to `bytes` in memory (32 of them: 320 MiB at the very worst, a few MiB in practice), and
   * past the queue the answer is a 503.
   */
  concurrent: 32,
  queued: 64,
  /**
   * Places in the slots and queue above that one client (by address) may hold at once; the rest
   * of its requests wait in a line of their own, up to `perClientQueued`, and are refused with 503
   * past it. Six is what a browser opens to one host over HTTP/1.1, so a page loads as it would
   * there, and one client holds at most a sixteenth of all places. The line is long enough for
   * every image a page asks for at once (they load lazily).
   */
  perClient: 6,
  perClientQueued: 64,
};

const upstream = createSlots(proxyLimits.concurrent, proxyLimits.queued);
const upstreamByClient = createClientSlots(proxyLimits.perClient, proxyLimits.perClientQueued);

export type ProxyResult =
  | { ok: true; type: RasterType; body: Uint8Array }
  | {
      ok: false;
      status: 403 | 413 | 415 | 502 | 503 | 504;
      why: 'blocked' | 'too_large' | 'not_a_raster_image' | 'upstream' | 'timeout' | 'busy';
    };

type Refusal = Extract<ProxyResult, { ok: false }>;
type Fetcher = (url: string, init: SafeFetchInit) => Promise<SafeResponse>;

/**
 * The image at `url`. Only JPEG, PNG, GIF, WebP and AVIF pass, judged by their first bytes
 * and not by the type the remote host claims (SVG, HTML and everything else are refused with
 * 415), so the type the proxy answers with is its own. At most `proxyLimits.concurrent` fetches
 * run at once; a request waits for a turn behind up to `proxyLimits.queued` others and is
 * refused with 503 beyond that, or when `signal` (the viewer's request) aborts while it waits.
 * Before that, a request with a `client` key (the viewer's address, the route's addressKey) waits
 * its turn in that client's own line (`proxyLimits.perClient`). When `signal` aborts during the
 * fetch, the fetch is stopped and its slot freed. `fetch` is safeFetch unless a test brings a stub.
 *
 * `avatar` (a URL signed with the avatar mark) asks for the small copy first when the address
 * has a known form (small.ts), and for the original once if the remote host answers that with
 * 400, 404 or a 5xx; any other failure is final. Both attempts share one slot and one
 * `timeoutMs`, and each is cut at `avatarBytes` (413 beyond it).
 */
export async function fetchProxiedImage(
  url: string,
  {
    fetch = safeFetch,
    slots = upstream,
    clients = upstreamByClient,
    client = null,
    signal,
    avatar = false,
  }: { fetch?: Fetcher; slots?: Slots; clients?: ClientSlots; client?: string | null; signal?: AbortSignal; avatar?: boolean } = {},
): Promise<ProxyResult> {
  const busy = { ok: false, status: 503, why: 'busy' } as const;
  // Without an address (none known) there is no line to wait in; the shared bound still holds.
  const releaseClient = client === null ? () => {} : await clients.acquire(client, signal);
  if (!releaseClient) return busy;
  try {
    const release = await slots.acquire(signal);
    if (!release) return busy;
    try {
      const result = await fetchFor(url, fetch, avatar, signal);
      // A viewer who left gets nothing; the fetch was stopped on the way (whatever it ended with).
      return signal?.aborted ? busy : result;
    } finally {
      release();
    }
  } finally {
    releaseClient();
  }
}

/** The image, or for an avatar its small copy first (see fetchProxiedImage); one `timeoutMs` in all. */
async function fetchFor(url: string, fetch: Fetcher, avatar: boolean, signal: AbortSignal | undefined): Promise<ProxyResult> {
  if (!avatar) return (await fetchImage(url, fetch, proxyLimits.bytes, proxyLimits.timeoutMs, signal)).result;
  const deadline = Date.now() + proxyLimits.timeoutMs;
  const small = smallRendition(url);
  if (small) {
    const first = await fetchImage(small, fetch, proxyLimits.avatarBytes, proxyLimits.timeoutMs, signal);
    if (!first.fallBack) return first.result;
  }
  return (await fetchImage(url, fetch, proxyLimits.avatarBytes, Math.max(1, deadline - Date.now()), signal)).result;
}

/** Remote answers to a small copy that the original may not share: a size the host refuses, a copy it cannot find or make. */
const fallsBack = (status: number) => status === 400 || status === 404 || status >= 500;

/** One fetch, and whether its failure was the remote host's answer that the original is worth asking for instead. */
async function fetchImage(
  url: string,
  fetch: Fetcher,
  maxBytes: number,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<{ result: ProxyResult; fallBack: boolean }> {
  const fail = (status: Refusal['status'], why: Refusal['why'], fallBack = false) => ({
    result: { ok: false as const, status, why },
    fallBack,
  });
  let response: SafeResponse;
  try {
    response = await fetch(url, {
      schemes: ['https:', 'http:'],
      maxRedirects: proxyLimits.redirects,
      maxBytes,
      timeoutMs,
      signal,
      headers: { accept: 'image/avif,image/webp,image/*', 'user-agent': 'peblish-media-proxy/1' },
    });
  } catch (error) {
    // Refused by this instance's own checks, timed out or unreachable: never retried.
    if (error instanceof BlockedDestinationError) return fail(403, 'blocked');
    if (error instanceof FetchTimeoutError) return fail(504, 'timeout');
    return fail(502, 'upstream');
  }
  if (response.status !== 200) return fail(502, 'upstream', fallsBack(response.status));
  if (response.truncated) return fail(413, 'too_large');
  const type = sniffRaster(response.body);
  if (!type) return fail(415, 'not_a_raster_image');
  return { result: { ok: true, type, body: response.body }, fallBack: false };
}
