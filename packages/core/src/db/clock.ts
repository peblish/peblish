import { AsyncLocalStorage } from 'node:async_hooks';
import { PostgresJsPreparedQuery } from 'drizzle-orm/postgres-js/session';

// How many database statements a request ran and how long they took, summed (statements that run side by side
// both count their whole time), for the web's Server-Timing header (web server/timing.ts). Every Drizzle statement,
// in a transaction or not, runs through PostgresJsPreparedQuery's execute or all: each is timed there, into the
// clock of the request it runs for, if that request keeps one. Two numbers added per statement, nothing logged.

export type QueryClock = { queries: number; ms: number };

declare global {
  var peblishQueryClock: AsyncLocalStorage<QueryClock> | undefined;
  var peblishQueryClockInstalled: boolean | undefined;
}

// One per process, on globalThis, as the pools are (db/pools.ts): a bundle can carry two copies of this module.
const scope = (globalThis.peblishQueryClock ??= new AsyncLocalStorage<QueryClock>());

/** Runs `run` with `clock` counting the statements it runs. */
export const timeQueries = <T>(clock: QueryClock, run: () => T): T => scope.run(clock, run);

type Statement = (this: unknown, ...args: unknown[]) => Promise<unknown>;

if (!globalThis.peblishQueryClockInstalled) {
  globalThis.peblishQueryClockInstalled = true;
  // A library's prototype, changed once: the one place every statement passes, with nothing else to hook.
  const prototype = PostgresJsPreparedQuery.prototype as unknown as Record<'execute' | 'all', Statement>;
  for (const method of ['execute', 'all'] as const) {
    const original = prototype[method];
    prototype[method] = function (...args) {
      const clock = scope.getStore();
      if (!clock) return original.apply(this, args);
      const start = performance.now();
      return original.apply(this, args).finally(() => {
        clock.queries += 1;
        clock.ms += performance.now() - start;
      });
    };
  }
}
