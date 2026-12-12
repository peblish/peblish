import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * The post limit every run starts from (e2e/global-setup.ts): no wait and 1000 posts an hour, since specs post
 * several times with one seeded account. The limit's own spec (limit.serial.spec.ts) sets it, then puts this back.
 */
export const postLimitBaseline = { perHour: 1000, wait: 0 };

/** Sets the post limit on the lane database (DATABASE_URL from scripts/lane.sh). */
export const setPostLimit = ({ perHour, wait }: { perHour: number; wait: number }) =>
  execFileSync('node', ['e2e/composer/seed.ts', 'limit', String(perHour), String(wait)], { cwd: join(import.meta.dirname, '../..') });
