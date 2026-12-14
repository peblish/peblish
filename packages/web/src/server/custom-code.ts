import { customCodeOn, readCustomCode, type CustomCode } from '@peblish/core/settings/custom-code';
import type { AnyRouter } from '@tanstack/react-router';
import { customCodeApplies } from '../shell/custom-code-pages.ts';

// An admin's custom code (core settings/custom-code.ts) in the pages it applies to (shell/custom-code-pages.ts):
// the CSS as a <style> and then the header, just before </head>; the footer just before </body>. Spliced into the
// page's HTML as it streams out of the router's page handler, outside React: React 19 hydrates <head> and <body>
// past elements it did not render, so the code's own <script>, <noscript>, <meta> and <link> elements neither
// break hydration nor are removed by it, and the code is never in the router's data. Only pages pass through the
// page handler (not the API, feeds, media, federation or health), and PEBLISH_CUSTOM_CODE=off (deploy/README.md)
// sends none at all.

/** What the router's page handler returns: a Response, or one with the stream's cleanup (TanStack's SsrResponse). */
type Rendered =
  | Response
  | { response: Response; serverSsrCleanup: 'none' }
  | { response: Response; serverSsrCleanup: 'stream'; dispose: (reason?: unknown) => undefined };
type Context = { request: Request; router: AnyRouter; responseHeaders: Headers };

const HEAD_END = '</head>';
const DOCUMENT_END = '</body></html>';

/**
 * The CSS as an element. A `</style` inside it would end the element early and the rest would be read as HTML, so
 * it is written `<\/style`, which CSS reads the same in a string or a comment (the only places it can be valid).
 */
export const styleElement = (css: string) => (css ? `<style id="pb-custom-css">${css.replace(/<\/(style)/gi, '<\\/$1')}</style>` : '');

/** The longest end of `text` that begins `pattern` (all of it included): what to hold back in case the next chunk completes it. */
function pending(text: string, pattern: string): number {
  for (let length = Math.min(pattern.length, text.length); length > 0; length--) if (text.endsWith(pattern.slice(0, length))) return length;
  return 0;
}

/**
 * The page's HTML with `head` inserted before its first `</head>` and `foot` before the `</body></html>` that ends
 * it (TanStack writes its own scripts before that, so the footer comes after them). Only what might be the start of
 * either tag is held back from a chunk, so the page streams as before.
 */
export function spliceHtml(body: ReadableStream<Uint8Array>, head: string, foot: string): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let headDone = head === '';
  let held = '';
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        // `stream: true` keeps a character cut between chunks for the next one.
        let text = held + decoder.decode(chunk, { stream: true });
        if (!headDone) {
          const at = text.indexOf(HEAD_END);
          if (at >= 0) {
            text = text.slice(0, at) + head + text.slice(at);
            headDone = true;
          }
        }
        const keep = Math.max(headDone ? 0 : pending(text, HEAD_END), foot ? pending(text, DOCUMENT_END) : 0);
        held = text.slice(text.length - keep);
        const ready = text.slice(0, text.length - keep);
        if (ready) controller.enqueue(encoder.encode(ready));
      },
      flush(controller) {
        held += decoder.decode();
        if (foot && held.endsWith(DOCUMENT_END)) held = held.slice(0, -DOCUMENT_END.length) + foot + DOCUMENT_END;
        if (held) controller.enqueue(encoder.encode(held));
      },
    }),
  );
}

/** The response with the code spliced in; nothing changes when there is none to add. */
function withCode(rendered: Rendered, code: CustomCode): Rendered {
  const head = styleElement(code.css) + code.header;
  const foot = code.footer;
  const response = rendered instanceof Response ? rendered : rendered.response;
  if ((!head && !foot) || !response.body || !response.headers.get('content-type')?.startsWith('text/html')) return rendered;
  const body = spliceHtml(response.body, head, foot);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  const spliced = new Response(body, { status: response.status, statusText: response.statusText, headers });
  if (rendered instanceof Response || rendered.serverSsrCleanup === 'none') return spliced;
  // A request that goes away cancels the spliced stream, which cancels the router's under it.
  const { dispose } = rendered;
  return {
    response: spliced,
    serverSsrCleanup: 'stream',
    dispose: (reason) => {
      dispose(reason);
      body.cancel(reason).catch(() => {});
    },
  };
}

/** Around the router's page handler (src/server.ts): the code is read while the page renders, for the pages it applies to. */
export function withCustomCode(render: (context: Context) => Rendered | Promise<Rendered>) {
  return async (context: Context): Promise<Rendered> => {
    if (!customCodeOn() || !customCodeApplies(context.router.state.matches.map((match) => match.routeId))) return render(context);
    const code = readCustomCode().catch((error: unknown) => {
      // The page goes out without it rather than fail.
      console.error('custom code: could not be read', error);
      return null;
    });
    const rendered = await render(context);
    const read = await code;
    return read ? withCode(rendered, read) : rendered;
  };
}
