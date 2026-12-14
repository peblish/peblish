import { AsyncLocalStorage } from 'node:async_hooks';
import { timeQueries, type QueryClock } from '@peblish/core/query-clock';
import { editable, type Fetch } from './fetch.ts';

// The Server-Timing header on page and server function answers (src/server.ts): where a request's time went
// before its answer started. A signed-in admin gets the parts; everyone else only the total, so how long someone's
// private work took is not told to them or to anyone watching. Kept in the request's own clock: a few numbers.

/** One request's clock, in milliseconds since the process started (performance.now). */
export type RequestClock = {
  start: number;
  /** The session check: how long it took, and whether it found a signed-in admin. */
  session?: { ms: number; admin: boolean };
  db: QueryClock;
  /** When the page began to render (the loaders and the page's data are done), and when its answer was ready. */
  render?: { start: number; end?: number };
};

declare global {
  var peblishRequestClock: AsyncLocalStorage<RequestClock> | undefined;
}

// One per process, on globalThis: a bundle can carry two copies of this module (core's db/pools.ts says why).
const scope = (globalThis.peblishRequestClock ??= new AsyncLocalStorage<RequestClock>());

const ms = (value: number) => Math.max(0, value).toFixed(1);

/** The header for a request timed by `clock`, answered at `end`. */
export function serverTiming(clock: RequestClock, end: number): string {
  const total = `total;dur=${ms(end - clock.start)}`;
  if (!clock.session?.admin) return total;
  const loaded = clock.render?.start ?? end;
  return [
    `session;dur=${ms(clock.session.ms)}`,
    `db;dur=${ms(clock.db.ms)};desc="${clock.db.queries} queries"`,
    `load;dur=${ms(loaded - clock.start)}`,
    ...(clock.render ? [`render;dur=${ms((clock.render.end ?? end) - clock.render.start)}`] : []),
    total,
  ].join(', ');
}

/** The session check of this request took `took` ms and found an admin or not (server/auth.ts). */
export function noteSession(took: number, admin: boolean): void {
  const clock = scope.getStore();
  if (clock) clock.session = { ms: took, admin };
}

/** The page's renderer (Start's stream handler), timed from its call to its answer: the loaders are done by then. */
export function timedRender<A, R>(render: (args: A) => R | Promise<R>) {
  return async (args: A): Promise<R> => {
    const clock = scope.getStore();
    const timed: RequestClock['render'] = { start: performance.now() };
    if (clock) clock.render = timed;
    try {
      return await render(args);
    } finally {
      timed.end = performance.now();
    }
  };
}

/** Pages (HTML) and server function answers get the header; others (federation, files, media) do not. */
const timed = (request: Request, response: Response) =>
  new URL(request.url).pathname.startsWith('/_serverFn/') || (response.headers.get('content-type')?.startsWith('text/html') ?? false);

/** Times each request and puts Server-Timing on its answer when it is a page or a server function's. */
export function withServerTiming<O>(next: Fetch<O>) {
  return async (request: Request, opts?: O): Promise<Response> => {
    const clock: RequestClock = { start: performance.now(), db: { queries: 0, ms: 0 } };
    const response = await scope.run(clock, () => timeQueries(clock.db, () => next(request, opts)));
    if (!timed(request, response)) return response;
    const answer = editable(response);
    answer.headers.set('server-timing', serverTiming(clock, performance.now()));
    return answer;
  };
}
