import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { db } from '../db/read.ts';
import { media } from '../db/tables/media.ts';
import { outbox } from '../db/tables/outbox.ts';
import { BlockedDestinationError, createSafeFetch, FetchTimeoutError, type SafeResponse } from '../net/fetch.ts';
import { bytes } from './__fixtures__/images.ts';
import { fetchProxiedImage, proxyLimits } from './proxy.ts';
import { createClientSlots, createSlots } from './slots.ts';

// A stub "remote host" on loopback. The proxy's own client refuses loopback, so tests that
// need to reach the stub use a client that calls ::1 public; the refusal test uses the real one.
const servers: http.Server[] = [];
const seen: { url: string; headers: http.IncomingHttpHeaders }[] = [];
afterEach(async () => {
  seen.length = 0;
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise((done) => {
          server.close(done);
          server.closeAllConnections();
        }),
    ),
  );
});

async function remote(reply: (url: string) => { status?: number; type?: string; body: Uint8Array | string }) {
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url ?? '', headers: req.headers });
    const { status = 200, type, body } = reply(req.url ?? '');
    res.writeHead(status, type ? { 'content-type': type } : {});
    res.end(body);
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '::1', done));
  const { port } = server.address() as AddressInfo;
  const fetch = createSafeFetch({ resolve: async () => ['::1'], isPublic: (address) => address === '::1' });
  return { url: (path: string) => `http://img.test:${port}${path}`, fetch };
}

test('a raster image is returned with the type its bytes show, not the type the host claims', async () => {
  const host = await remote(() => ({ type: 'text/plain', body: bytes('webpLossy') }));
  expect(await fetchProxiedImage(host.url('/a'), { fetch: host.fetch })).toEqual({
    ok: true,
    type: 'image/webp',
    body: expect.any(Uint8Array),
  });
});

test('SVG, HTML, an image that claims another type and an empty body are refused with 415', async () => {
  const bodies = {
    '/svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '/html': '<html><script>alert(1)</script></html>',
    '/empty': '',
  };
  const host = await remote((path) => ({ type: 'image/png', body: bodies[path as keyof typeof bodies] ?? '' }));
  for (const path of Object.keys(bodies))
    expect(await fetchProxiedImage(host.url(path), { fetch: host.fetch }), path).toMatchObject({ ok: false, status: 415 });
});

test('an image past the size limit is refused with 413, not cut', async () => {
  const host = await remote(() => ({ type: 'image/png', body: Buffer.concat([bytes('png'), Buffer.alloc(proxyLimits.bytes)]) }));
  expect(await fetchProxiedImage(host.url('/big'), { fetch: host.fetch })).toMatchObject({ ok: false, status: 413 });
});

test('a remote error is a 502, and an unreachable host too', async () => {
  const host = await remote(() => ({ status: 404, type: 'text/html', body: 'gone' }));
  expect(await fetchProxiedImage(host.url('/a'), { fetch: host.fetch })).toMatchObject({ ok: false, status: 502 });
  const dead = createSafeFetch({ resolve: async () => ['::1'], isPublic: () => true });
  expect(await fetchProxiedImage('http://dead.test:1/a.png', { fetch: dead })).toMatchObject({ ok: false, status: 502 });
});

test('the real client refuses private and loopback addresses with 403 and reaches nobody', async () => {
  const host = await remote(() => ({ type: 'image/png', body: bytes('png') }));
  const port = new URL(host.url('/')).port;
  for (const url of [
    `http://127.0.0.1:${port}/a.png`,
    `http://[::1]:${port}/a.png`,
    `http://localhost:${port}/a.png`,
    'http://10.0.0.1/a.png',
    'http://169.254.169.254/latest/meta-data/',
  ]) {
    expect(await fetchProxiedImage(url), url).toMatchObject({ ok: false, status: 403, why: 'blocked' });
  }
  expect(seen).toEqual([]);
});

test('nothing of the viewer goes upstream, and nothing fetched is stored', async () => {
  const host = await remote(() => ({ type: 'image/png', body: bytes('png') }));
  await fetchProxiedImage(host.url('/pic.png?x=1'), { fetch: host.fetch });
  expect(seen.map((request) => request.url)).toEqual(['/pic.png?x=1']);
  // Host, a fixed user agent and what the fetch itself needs: no cookie, referrer, language, forwarded address or auth.
  expect(Object.keys(seen[0]?.headers ?? {}).sort()).toEqual(['accept', 'accept-encoding', 'connection', 'host', 'user-agent']);
  expect(seen[0]?.headers['user-agent']).toBe('peblish-media-proxy/1');
  expect([(await db().select().from(media)).length, (await db().select().from(outbox)).length]).toEqual([0, 0]);
});

/** A fetch whose answers are released by hand, to hold requests in flight. */
function held() {
  const releases: (() => void)[] = [];
  const fetch = (url: string) =>
    new Promise<SafeResponse>((resolve) => {
      releases.push(() => resolve({ status: 200, headers: new Headers(), body: bytes('png'), url }));
    });
  return { fetch, releases, started: () => releases.length };
}

test('upstream fetches are bounded: past the running slots requests queue, past the queue they get a 503', async () => {
  expect([proxyLimits.concurrent, proxyLimits.queued]).toEqual([32, 64]);
  const { fetch, releases, started } = held();
  // The default slots, as the route uses them.
  const requests = Array.from({ length: proxyLimits.concurrent + proxyLimits.queued }, (_, i) =>
    fetchProxiedImage(`https://img.test/${i}`, { fetch }),
  );
  await vi.waitFor(() => expect(started()).toBe(proxyLimits.concurrent));
  // Slots and queue are full: the next one is refused at once and starts nothing.
  expect(await fetchProxiedImage('https://img.test/over', { fetch })).toEqual({ ok: false, status: 503, why: 'busy' });
  expect(started()).toBe(proxyLimits.concurrent);
  // Each finished fetch hands its slot to the next waiter, in order, until all have run.
  for (let done = 0; done < requests.length; done++) {
    await vi.waitFor(() => expect(releases.length).toBeGreaterThan(done));
    releases[done]?.();
  }
  expect((await Promise.all(requests)).every((result) => result.ok)).toBe(true);
  expect(started()).toBe(requests.length);
  // And the slots are free again.
  const again = held();
  const next = fetchProxiedImage('https://img.test/again', { fetch: again.fetch });
  await vi.waitFor(() => expect(again.started()).toBe(1));
  again.releases[0]?.();
  expect(await next).toMatchObject({ ok: true });
});

test('a fetch that fails, or throws, gives its slot back', async () => {
  const slots = createSlots(1, 0);
  const failing = async (): Promise<SafeResponse> => {
    throw new Error('connection reset');
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(await fetchProxiedImage('https://img.test/a', { fetch: failing, slots })).toMatchObject({ ok: false, status: 502 });
  }
  const { fetch, releases } = held();
  const running = fetchProxiedImage('https://img.test/b', { fetch, slots });
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  expect(await fetchProxiedImage('https://img.test/c', { fetch, slots })).toMatchObject({ ok: false, status: 503 });
  releases[0]?.();
  expect(await running).toMatchObject({ ok: true });
});

test('a request aborted while it waits leaves the queue, takes no slot and starts nothing', async () => {
  const slots = createSlots(1, 1);
  const { fetch, releases, started } = held();
  const running = fetchProxiedImage('https://img.test/a', { fetch, slots });
  await vi.waitFor(() => expect(started()).toBe(1));
  // Slot taken, one place in the queue: this one waits.
  const controller = new AbortController();
  const gone = fetchProxiedImage('https://img.test/b', { fetch, slots, signal: controller.signal });
  controller.abort();
  expect(await gone).toEqual({ ok: false, status: 503, why: 'busy' });
  // Its place is free again: another request can wait, and gets the slot when the first finishes.
  const next = fetchProxiedImage('https://img.test/c', { fetch, slots });
  releases[0]?.();
  await vi.waitFor(() => expect(started()).toBe(2));
  releases[1]?.();
  expect([await running, await next].every((result) => result.ok)).toBe(true);
  // b was never fetched, and an already-aborted signal does not even take a free slot.
  expect(started()).toBe(2);
  expect(await fetchProxiedImage('https://img.test/d', { fetch, slots, signal: AbortSignal.abort() })).toMatchObject({ status: 503 });
  expect(started()).toBe(2);
});

test('one client holds at most its share of the slots, its other requests wait in its own line, and others still get through', async () => {
  expect([proxyLimits.perClient, proxyLimits.perClientQueued]).toEqual([6, 64]);
  const { fetch, releases, started } = held();
  // The default limits, as the route uses them: one client asks for more than its line holds.
  const own = Array.from({ length: proxyLimits.perClient + proxyLimits.perClientQueued }, (_, i) =>
    fetchProxiedImage(`https://img.test/a${i}`, { fetch, client: 'a' }),
  );
  await vi.waitFor(() => expect(started()).toBe(proxyLimits.perClient));
  // Its line is full: the next one is refused at once, while another client starts straight away.
  expect(await fetchProxiedImage('https://img.test/a-over', { fetch, client: 'a' })).toEqual({ ok: false, status: 503, why: 'busy' });
  const other = fetchProxiedImage('https://img.test/b', { fetch, client: 'b' });
  await vi.waitFor(() => expect(started()).toBe(proxyLimits.perClient + 1));
  expect(started()).toBe(proxyLimits.perClient + 1);
  // Every finished fetch lets the client's next one in, until all have run.
  for (let done = 0; done < own.length + 1; done++) {
    await vi.waitFor(() => expect(releases.length).toBeGreaterThan(done));
    releases[done]?.();
  }
  expect((await Promise.all([...own, other])).every((result) => result.ok)).toBe(true);
});

test('a client line waits in front of the shared slots, and is dropped once it is empty', async () => {
  const slots = createSlots(3, 0);
  const clients = createClientSlots(2, 1);
  const { fetch, releases, started } = held();
  const a = [0, 1, 2].map((i) => fetchProxiedImage(`https://img.test/a${i}`, { fetch, slots, clients, client: 'a' }));
  await vi.waitFor(() => expect(started()).toBe(2));
  // Two running and one waiting in its line: a takes no third slot, so b gets it.
  const b = fetchProxiedImage('https://img.test/b', { fetch, slots, clients, client: 'b' });
  await vi.waitFor(() => expect(started()).toBe(3));
  expect(clients.size).toBe(2);
  for (let done = 0; done < 4; done++) {
    await vi.waitFor(() => expect(releases.length).toBeGreaterThan(done));
    releases[done]?.();
  }
  expect((await Promise.all([...a, b])).every((result) => result.ok)).toBe(true);
  expect(clients.size).toBe(0);
});

test('a request whose viewer leaves during the fetch stops that fetch and frees its slots', async () => {
  const slots = createSlots(1, 0);
  const clients = createClientSlots(1, 0);
  let started = false;
  const stopped: unknown[] = [];
  // Answers only when stopped, as a slow host would.
  const hanging = (_url: string, init: { signal?: AbortSignal }) =>
    new Promise<SafeResponse>((_resolve, reject) => {
      started = true;
      init.signal?.addEventListener('abort', () => {
        stopped.push(init.signal?.reason);
        reject(init.signal?.reason);
      });
    });
  const controller = new AbortController();
  const gone = fetchProxiedImage('https://img.test/a', { fetch: hanging, slots, clients, client: 'a', signal: controller.signal });
  await vi.waitFor(() => expect(started).toBe(true));
  controller.abort();
  expect(await gone).toEqual({ ok: false, status: 503, why: 'busy' });
  expect(stopped).toHaveLength(1);
  // The slot and the client's line are free again.
  const { fetch, releases } = held();
  const next = fetchProxiedImage('https://img.test/b', { fetch, slots, clients, client: 'a' });
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  releases[0]?.();
  expect(await next).toMatchObject({ ok: true });
  expect(clients.size).toBe(0);
});

describe('a URL with the avatar mark', () => {
  const big = (size: number) => Buffer.concat([bytes('png'), Buffer.alloc(size - bytes('png').length)]);

  test('asks for the small copy of a known address form, and serves it', async () => {
    const host = await remote((path) => ({ type: 'image/webp', body: path.includes('thumbnail') ? bytes('webpLossy') : big(1024 * 1024) }));
    const result = await fetchProxiedImage(host.url('/pictrs/image/a.png'), { fetch: host.fetch, avatar: true });
    expect(result).toEqual({ ok: true, type: 'image/webp', body: expect.any(Uint8Array) });
    expect(seen.map((request) => request.url)).toEqual(['/pictrs/image/a.png?format=webp&thumbnail=96']);
  });

  test('asks for the original once when the remote host answers the small copy with 400, 404 or a 5xx', async () => {
    for (const status of [400, 404, 500, 503]) {
      seen.length = 0;
      const host = await remote((path) => (path.includes('?') ? { status, body: 'no' } : { type: 'image/png', body: bytes('png') }));
      expect(await fetchProxiedImage(host.url('/pictrs/image/a.png'), { fetch: host.fetch, avatar: true }), String(status)).toMatchObject({
        ok: true,
        type: 'image/png',
      });
      expect(seen.map((request) => request.url)).toEqual(['/pictrs/image/a.png?format=webp&thumbnail=96', '/pictrs/image/a.png']);
    }
    // Both failing is one 502, after two requests.
    seen.length = 0;
    const down = await remote(() => ({ status: 502, body: 'down' }));
    expect(await fetchProxiedImage(down.url('/api/v4/image/a.png'), { fetch: down.fetch, avatar: true })).toMatchObject({ status: 502 });
    expect(seen.map((request) => request.url)).toEqual(['/api/v4/image/a.png?max_size=96', '/api/v4/image/a.png']);
  });

  test('takes both attempts within the one slot it was given', async () => {
    const slots = createSlots(1, 0);
    const host = await remote((path) => (path.includes('?') ? { status: 404, body: 'no' } : { type: 'image/png', body: bytes('png') }));
    expect(await fetchProxiedImage(host.url('/pictrs/image/a.png'), { fetch: host.fetch, slots, avatar: true })).toMatchObject({
      ok: true,
    });
  });

  test('any other failure of the small copy is final: another status, too large, not a picture, a timeout, a refused address', async () => {
    const answers = [
      [{ status: 403, body: 'no' }, 502],
      [{ type: 'image/png', body: big(proxyLimits.avatarBytes + 1) }, 413],
      [{ type: 'image/png', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }, 415],
    ] as const;
    for (const [answer, status] of answers) {
      seen.length = 0;
      const host = await remote((path) => (path.includes('?') ? answer : { type: 'image/png', body: bytes('png') }));
      expect(await fetchProxiedImage(host.url('/pictrs/image/a.png'), { fetch: host.fetch, avatar: true })).toMatchObject({
        ok: false,
        status,
      });
      expect(seen).toHaveLength(1);
    }
    for (const [error, status] of [
      [new FetchTimeoutError('late'), 504],
      [new BlockedDestinationError('private'), 403],
      [new Error('a redirect to a host whose media is not allowed'), 502],
    ] as const) {
      const asked: string[] = [];
      const fetch = async (url: string): Promise<SafeResponse> => {
        asked.push(url);
        throw error;
      };
      expect(await fetchProxiedImage('https://lemmy.test/pictrs/image/a.png', { fetch, avatar: true })).toMatchObject({ status });
      expect(asked).toEqual(['https://lemmy.test/pictrs/image/a.png?format=webp&thumbnail=96']);
    }
  });

  test('is held to 256 KiB, read no further, whether the host sent the small copy, ignored the size or the address has no small form', async () => {
    expect(proxyLimits.avatarBytes).toBe(262_144);
    // A host that ignores the size request answers with the original.
    const ignoring = await remote(() => ({ type: 'image/png', body: big(2 * 1024 * 1024) }));
    expect(await fetchProxiedImage(ignoring.url('/pictrs/image/a.png'), { fetch: ignoring.fetch, avatar: true })).toEqual({
      ok: false,
      status: 413,
      why: 'too_large',
    });
    for (const [size, ok] of [
      [proxyLimits.avatarBytes, true],
      [proxyLimits.avatarBytes + 1, false],
    ] as const) {
      const host = await remote(() => ({ type: 'image/png', body: big(size) }));
      const result = await fetchProxiedImage(host.url('/static/media/a.png'), { fetch: host.fetch, avatar: true });
      expect(result, String(size)).toMatchObject({ ok });
      if (result.ok) expect(result.body).toHaveLength(size);
    }
    // The client is asked to stop at the cap, so no more than that is ever held.
    const limits: number[] = [];
    const fetch = async (url: string, init: { maxBytes: number }): Promise<SafeResponse> => {
      limits.push(init.maxBytes);
      return { status: 404, headers: new Headers(), body: new Uint8Array(), url };
    };
    await fetchProxiedImage('https://lemmy.test/pictrs/image/a.png', { fetch, avatar: true });
    expect(limits).toEqual([proxyLimits.avatarBytes, proxyLimits.avatarBytes]);
  });

  test('shares one deadline between the small copy and the original', async () => {
    const timeouts: number[] = [];
    const fetch = async (url: string, init: { timeoutMs: number }): Promise<SafeResponse> => {
      timeouts.push(init.timeoutMs);
      await new Promise((done) => setTimeout(done, 30));
      return { status: 500, headers: new Headers(), body: new Uint8Array(), url };
    };
    await fetchProxiedImage('https://lemmy.test/pictrs/image/a.png', { fetch, avatar: true });
    expect(timeouts[0]).toBe(proxyLimits.timeoutMs);
    expect(timeouts[1]).toBeLessThanOrEqual(proxyLimits.timeoutMs - 25);
  });

  test('without the mark nothing changes: the address as it is, and the 10 MiB limit', async () => {
    const host = await remote(() => ({ type: 'image/png', body: big(1024 * 1024) }));
    expect(await fetchProxiedImage(host.url('/pictrs/image/a.png'), { fetch: host.fetch })).toMatchObject({ ok: true });
    expect(seen.map((request) => request.url)).toEqual(['/pictrs/image/a.png']);
  });
});
