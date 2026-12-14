import { constants, createBrotliCompress, createGzip, type BrotliCompress, type Gzip } from 'node:zlib';
import type { Fetch } from './fetch.ts';

// The server's own text answers, compressed by what the request accepts (src/server.ts): pages, server function
// data, JSON and the scripts and styles the app serves itself. Brotli first, then gzip; nothing else is touched.
// A streamed page stays streamed: what has arrived is flushed through before waiting for more, so the browser
// renders as before.

export type Encoding = 'br' | 'gzip';

/** Smaller than this, a body is sent as it is: compressing would save nothing worth the work. */
const MIN_BYTES = 1024;

/** Text the server writes: compressible. Images, video, fonts and archives are left alone (already compressed). */
const compressible = (type: string) =>
  /^(text\/|application\/(json|javascript|x-javascript|xml|x-ndjson|x-tss-framed|[\w.+-]*\+(json|xml))|image\/svg\+xml)/i.test(type);

/** The encoding to answer `accept` (an Accept-Encoding value) with: br, then gzip, by its q-values; null for none. */
export function chooseEncoding(accept: string | null): Encoding | null {
  if (!accept) return null;
  const q = new Map<string, number>();
  for (const part of accept.split(',')) {
    const [name = '', ...params] = part.trim().toLowerCase().split(';');
    const weight = params.map((param) => /^\s*q=([\d.]+)\s*$/.exec(param)?.[1]).find((value) => value !== undefined);
    q.set(name, weight === undefined ? 1 : Number(weight));
  }
  const of = (name: Encoding) => q.get(name) ?? q.get('*') ?? 0;
  if (of('br') > 0) return 'br';
  if (of('gzip') > 0) return 'gzip';
  return null;
}

/** Whether `response` to `request` is one this compresses at all (whatever the request accepts). */
export function compresses(request: Request, response: Response): boolean {
  if (request.method === 'HEAD' || request.headers.has('range')) return false;
  if (response.status < 200 || response.status === 204 || response.status === 206 || response.status === 304) return false;
  if (!response.body || response.headers.has('content-encoding') || response.headers.has('content-range')) return false;
  if (/(^|,)\s*no-transform\s*(,|$)/i.test(response.headers.get('cache-control') ?? '')) return false;
  // The media routes serve stored and proxied images as they are.
  if (new URL(request.url).pathname.startsWith('/media/')) return false;
  if (!compressible(response.headers.get('content-type') ?? '')) return false;
  const length = response.headers.get('content-length');
  return length === null || Number(length) >= MIN_BYTES;
}

type Read = ReadableStreamReadResult<Uint8Array>;
type Ahead = { head: Uint8Array[]; ended: boolean; waiting?: Promise<Read> };

/**
 * What of the body is already there, up to MIN_BYTES: its chunks, whether it ended, and the read still waiting when
 * a chunk was not ready. A body made at once (most data, every refusal) is known small or not without a length,
 * and a streamed page is never held for chunks still to come.
 */
async function readAhead(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<Ahead> {
  const head: Uint8Array[] = [];
  let size = 0;
  while (size < MIN_BYTES) {
    const read = reader.read();
    const ready = await Promise.race([read, new Promise<null>((resolve) => setImmediate(() => resolve(null)))]);
    if (ready === null) return { head, ended: false, waiting: read };
    if (ready.done) return { head, ended: true };
    head.push(ready.value);
    size += ready.value.byteLength;
  }
  return { head, ended: false };
}

/** The body, read ahead as `ahead`, compressed as `encoding` and flushed through as chunks come. */
function compressed(reader: ReadableStreamDefaultReader<Uint8Array>, ahead: Ahead, encoding: Encoding): ReadableStream<Uint8Array> {
  const zip: BrotliCompress | Gzip =
    // Quality 5: most of brotli's gain at a fraction of its top settings' time, for answers made per request.
    encoding === 'br' ? createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : createGzip({ level: 6 });
  // Set once the body has ended or the client has gone: no flush or end after it.
  let ended = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      zip.on('data', (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)));
      zip.on('end', () => controller.close());
      zip.on('error', (error) => controller.error(error));
      // Flushed once per burst: the chunks a render hands over together are compressed together (flushing each
      // tiny one tripled gzip's size), and what has come is sent before the stream waits for more.
      let flushing = false;
      const flushSoon = () => {
        if (flushing) return;
        flushing = true;
        setImmediate(() => {
          flushing = false;
          if (!ended) zip.flush();
        });
      };
      void (async () => {
        try {
          for (const chunk of ahead.head) zip.write(chunk);
          if (ahead.head.length) flushSoon();
          let waiting = ahead.waiting;
          for (;;) {
            const { done, value } = await (waiting ?? reader.read());
            waiting = undefined;
            if (done) break;
            zip.write(value);
            flushSoon();
          }
          if (ended) return;
          ended = true;
          zip.end();
        } catch (error) {
          zip.destroy(error instanceof Error ? error : new Error(String(error)));
        }
      })();
    },
    cancel(reason) {
      ended = true;
      zip.destroy();
      return reader.cancel(reason);
    },
  });
}

/** The chunks as one. */
const joined = (chunks: Uint8Array[]) => {
  const all = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return all;
};

/** Compresses the answers `compresses` allows, by the request's Accept-Encoding, and says it varies by it. */
export function withCompression<O>(next: Fetch<O>) {
  return async (request: Request, opts?: O): Promise<Response> => {
    const response = await next(request, opts);
    if (!compresses(request, response) || !response.body) return response;
    // A new answer with its own headers (as fetch.ts's editable does), its body the original's or the compressed one.
    const headers = new Headers(response.headers);
    const vary = headers.get('vary');
    if (!vary?.split(',').some((name) => /^\s*(accept-encoding|\*)\s*$/i.test(name)))
      headers.set('vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
    const encoding = chooseEncoding(request.headers.get('accept-encoding'));
    const init = { status: response.status, statusText: response.statusText, headers };
    if (!encoding) return new Response(response.body, init);
    const reader = response.body.getReader();
    const ahead = await readAhead(reader);
    // Ended under MIN_BYTES without a length to tell: sent as it is.
    if (ahead.ended) return new Response(joined(ahead.head), init);
    const etag = headers.get('etag');
    // The bytes differ from the uncompressed answer's: a strong validator becomes a weak one.
    if (etag && !etag.startsWith('W/')) headers.set('etag', `W/${etag}`);
    headers.delete('content-length');
    headers.set('content-encoding', encoding);
    return new Response(compressed(reader, ahead, encoding), init);
  };
}
