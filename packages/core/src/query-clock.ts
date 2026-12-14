// The request clock for database statements (db/clock.ts), for the web's Server-Timing header: counts and times,
// no handle to the database.
export { timeQueries, type QueryClock } from './db/clock.ts';
