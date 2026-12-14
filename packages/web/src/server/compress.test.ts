import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { chooseEncoding, withCompression } from './compress.ts';

const text = (size: number) => 'a feed row '.repeat(Math.ceil(size / 11)).slice(0, size);

test('br before gzip by q-value; refused or unknown encodings are not used', () => {
  expect(chooseEncoding('gzip, deflate, br')).toBe('br');
  expect(chooseEncoding('br;q=0, gzip')).toBe('gzip');
  expect(chooseEncoding('*')).toBe('br');
  expect(chooseEncoding('identity')).toBeNull();
  expect(chooseEncoding(null)).toBeNull();
});

test('a streamed page keeps streaming: its first part arrives compressed before the rest is written', async () => {
  let release = () => {};
  const later = new Promise<void>((resolve) => (release = resolve));
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(text(4000)));
      await later;
      controller.enqueue(new TextEncoder().encode('</html>'));
      controller.close();
    },
  });
  const response = await withCompression(async () => new Response(body, { headers: { 'content-type': 'text/html' } }))(
    new Request('http://feddit.test/local', { headers: { 'accept-encoding': 'gzip' } }),
  );
  expect([response.headers.get('content-encoding'), response.headers.get('vary')]).toEqual(['gzip', 'Accept-Encoding']);
  const reader = response.body!.getReader();
  const first = await reader.read();
  expect(first.value?.byteLength).toBeGreaterThan(0);
  release();
  const parts = [first.value!];
  for (let read = await reader.read(); !read.done; read = await reader.read()) parts.push(read.value);
  expect(gunzipSync(Buffer.concat(parts)).toString()).toBe(text(4000) + '</html>');
});

test('small bodies, images, the media routes, no-transform and HEAD go as they are', async () => {
  const answer = (path: string, body: string, headers: Record<string, string>, method = 'GET') =>
    withCompression(async () => new Response(method === 'HEAD' ? null : body, { headers }))(
      new Request(`http://feddit.test${path}`, { method, headers: { 'accept-encoding': 'br, gzip' } }),
    );
  const plain = { 'content-type': 'application/json' };
  for (const response of [
    await answer('/_serverFn/x', '{"ok":true}', plain),
    await answer('/media/a.png', text(4000), { 'content-type': 'text/plain' }),
    await answer('/logo.png', text(4000), { 'content-type': 'image/png' }),
    await answer('/local', text(4000), { 'content-type': 'text/html', 'cache-control': 'no-transform' }),
    await answer('/local', '', { 'content-type': 'text/html' }, 'HEAD'),
  ])
    expect(response.headers.get('content-encoding')).toBeNull();
  const big = await answer('/_serverFn/x', text(4000), plain);
  expect(brotliDecompressSync(Buffer.from(await big.arrayBuffer())).toString()).toBe(text(4000));
});

test('a client that leaves mid-stream stops the page cleanly: nothing thrown after it is gone', async () => {
  let release = () => {};
  const later = new Promise<void>((resolve) => (release = resolve));
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(text(4000)));
      await later;
      if (!cancelled) controller.enqueue(new TextEncoder().encode('</html>'));
    },
    cancel() {
      cancelled = true;
    },
  });
  const response = await withCompression(async () => new Response(body, { headers: { 'content-type': 'text/html' } }))(
    new Request('http://feddit.test/local', { headers: { 'accept-encoding': 'br' } }),
  );
  const reader = response.body!.getReader();
  await reader.read();
  await reader.cancel();
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(cancelled).toBe(true);
});
