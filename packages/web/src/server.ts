// First: every console method in the web process goes through the log boundary.
import './server/log-boundary-install.ts';
import { createServerEntry, createStartHandler, defaultStreamHandler } from '@tanstack/react-start/server';
import { getServerFnById } from '#tanstack-start-server-fn-resolver';
import { getRouter } from './router.tsx';
import { serverChain } from './server/chain.ts';
import { withCompression } from './server/compress.ts';
import { withCustomCode } from './server/custom-code.ts';
import { withRequestEndpoint } from './server/endpoint.ts';
import { timedRender, withServerTiming } from './server/timing.ts';

// The server entry (TanStack Start picks up src/server.ts): federation first, then the UI, with
// signed-out page renders capped (server/render-cap.ts); HTML responses get the security baseline
// (server/chain.ts holds the order). The handler is built here rather than taken from
// `@tanstack/react-start/server-entry`, whose default export already wraps it in Start's logging
// catch: withClientAborts must see an error first, so a client that left mid-request is not
// logged while every other error still reaches that catch (createServerEntry) and its log line.
// Outside it all, each request runs with its endpoint (method and route template) known to the
// log boundary, so every line it logs, Start's included, names the page without its path. Around the entry: each
// request is timed (a Server-Timing header on pages and server functions, server/timing.ts, its render from the
// stream handler's call) and its text answer compressed by what the request accepts (server/compress.ts). A page
// the admin's custom code applies to gets it spliced in as it streams (server/custom-code.ts).
const entry = createServerEntry({
  fetch: serverChain(createStartHandler(timedRender(withCustomCode(defaultStreamHandler)))),
});

/** The router, for matching a path to its route template only. */
const router = getRouter();
const routeOf = (pathname: string) => router.getMatchedRoutes(pathname)[2]?.id ?? null;

/**
 * A server function's registered name, from the build's own registry (TanStack Start's resolver,
 * which looks the id up exactly and throws for one it does not know): its metadata's name, or
 * null. Resolving loads the function's module, as answering the call does anyway.
 */
async function functionOf(id: string): Promise<string | null> {
  const action: unknown = await getServerFnById(id, { origin: 'client' });
  const meta = typeof action === 'function' && 'serverFnMeta' in action ? action.serverFnMeta : undefined;
  return meta && typeof meta === 'object' && 'id' in meta && meta.id === id && 'name' in meta && typeof meta.name === 'string'
    ? meta.name
    : null;
}

export default { fetch: withRequestEndpoint(withServerTiming(withCompression(entry.fetch)), routeOf, functionOf) };
