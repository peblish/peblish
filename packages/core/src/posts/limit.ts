import { attemptWithin } from '../identity/throttle.ts';
import { readSetting } from '../settings/read.ts';

// The website's post limit, per account: at most `posting.per_hour` new posts in an hour and a
// wait of `posting.wait_minutes` after each (0: none), both site settings an admin sets. Counted
// in the throttles table like the other forms, with the same rule for every account, admins too.

export type PostCount =
  | { ok: true; refund(): Promise<void> }
  /** `post.too_soon`: within the wait after the last post; `post.hourly_limit`: the hour's posts are used. */
  | { ok: false; reason: 'post.too_soon' | 'post.hourly_limit'; secondsLeft: number };

/**
 * Counts one new post before it is made. The wait is counted first, so an attempt it refuses
 * costs nothing from the hour; a refused attempt takes back what it counted, so trying again
 * does not move the time the next post can be made. The caller refunds an allowed count whose
 * post was not made in the end.
 */
export async function countPost(actorId: string): Promise<PostCount> {
  const [perHour, wait] = await Promise.all([readSetting('posting.per_hour'), readSetting('posting.wait_minutes')]);
  const waited = wait > 0 ? await attemptWithin('post-wait', actorId, { max: 1, seconds: wait * 60 }) : null;
  if (waited && !waited.allowed) {
    await waited.refund();
    return { ok: false, reason: 'post.too_soon', secondsLeft: waited.secondsLeft };
  }
  const hour = await attemptWithin('post', actorId, { max: perHour, seconds: 60 * 60 });
  if (!hour.allowed) {
    await hour.refund();
    await waited?.refund();
    return { ok: false, reason: 'post.hourly_limit', secondsLeft: hour.secondsLeft };
  }
  return {
    ok: true,
    async refund() {
      await hour.refund();
      await waited?.refund();
    },
  };
}
