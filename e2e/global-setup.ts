import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { postLimitBaseline, setPostLimit } from './composer/limit.ts';

/**
 * Starts every run with empty throttle counters. The specs that fail a sign-in on purpose leave
 * 9 of the 10 a client address may make in 15 minutes, so a second run soon after the first can
 * be refused ("Too many attempts") on a lane database. CI databases are fresh, so this only
 * serves repeated local runs. Then the post limit's baseline (composer/limit.ts): specs post
 * several times with one seeded account, which the default wait between posts would refuse.
 * Against a remote BASE_URL there is no database to reach.
 */
export default function globalSetup() {
  if (process.env.BASE_URL) return;
  const root = join(import.meta.dirname, '..');
  execFileSync('node', ['e2e/support/reset-throttles.ts'], { cwd: root });
  // A run stopped mid-way may have left the lane database's admins made members by the last-admin spec, or the
  // Admins specs' own admins in place: give the first back and retire the second (seed-admins.ts tidy).
  execFileSync('node', ['packages/core/src/testing/seed-admins.ts', 'tidy'], { cwd: root });
  setPostLimit(postLimitBaseline);
}
