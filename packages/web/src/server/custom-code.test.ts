import { expect, test } from 'vitest';
import { spliceHtml, styleElement } from './custom-code.ts';

// The splice that puts custom code into a page as it streams: before the first </head> and before the
// </body></html> that ends the document, whatever the chunks, and nowhere else.

const encoder = new TextEncoder();

/** `parts` as a byte stream, one chunk each, so a tag or a character can be cut between chunks. */
const stream = (parts: (string | Uint8Array)[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(typeof part === 'string' ? encoder.encode(part) : part);
      controller.close();
    },
  });
const read = async (body: ReadableStream<Uint8Array>) => new Response(body).text();

const page = '<!DOCTYPE html><html><head><title>x</title></head><body><main>é😀</main><script>a()</script></body></html>';
const head = '<meta name="a" content="b"><script>h()</script>';
const foot = '<noscript><img src="/p.gif" alt=""></noscript><script>f()</script>';
const expected = page.replace('</head>', `${head}</head>`).replace('</body></html>', `${foot}</body></html>`);

test('whole, or cut at every character, the code lands once in each place', async () => {
  expect(await read(spliceHtml(stream([page]), head, foot))).toBe(expected);
  // By code point: a cut inside a character is the next test's, in bytes.
  const points = [...page];
  for (let cut = 1; cut < points.length; cut++)
    expect(await read(spliceHtml(stream([points.slice(0, cut).join(''), points.slice(cut).join('')]), head, foot)), String(cut)).toBe(
      expected,
    );
  // One character at a time.
  expect(await read(spliceHtml(stream([...page]), head, foot))).toBe(expected);
});

test('a character cut between chunks survives', async () => {
  const bytes = encoder.encode(page);
  const at = bytes.indexOf(0xf0) + 2;
  expect(await read(spliceHtml(stream([bytes.slice(0, at), bytes.slice(at)]), head, foot))).toBe(expected);
});

test('only a header, only a footer, and a </body> that does not end the document', async () => {
  expect(await read(spliceHtml(stream([page]), head, ''))).toBe(page.replace('</head>', `${head}</head>`));
  expect(await read(spliceHtml(stream([page]), '', foot))).toBe(page.replace('</body></html>', `${foot}</body></html>`));
  const quoted = '<html><head></head><body><pre>&lt;/body&gt;&lt;/html&gt;</pre></body></html><!-- after -->';
  expect(await read(spliceHtml(stream([quoted]), '', foot))).toBe(quoted);
});

test('CSS cannot end its own element early', () => {
  expect(styleElement('')).toBe('');
  expect(styleElement('a::after { content: "</style><script>x()</script>" }')).toBe(
    '<style id="pb-custom-css">a::after { content: "<\\/style><script>x()</script>" }</style>',
  );
  expect(styleElement('/* </STYLE> */ b{}')).toBe('<style id="pb-custom-css">/* <\\/STYLE> */ b{}</style>');
});
