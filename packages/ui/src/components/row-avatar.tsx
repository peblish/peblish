import { useSyncExternalStore } from 'react';
import { Avatar } from './avatar.tsx';

// The feed rows' small avatars (PostRow) and the post page's byline, which draws the same ones: its own
// module, so the post page takes the avatar without the row.

/**
 * Avatar addresses that failed to load, and when. The rows of one person share one address: once a
 * row's picture fails, the others show the initial without asking again for a short while. A
 * browser does not tell a page why a picture failed, so a passing failure (a busy proxy) is held
 * like a refusal; the hold is short for that reason, and a browser that keeps the proxy's refusal
 * does the longer wait itself. Filled in the browser only, by a picture that fails once the page
 * is live: one that failed before then is not recorded, and costs one more request.
 */
const FAILED_AVATAR_MS = 30_000;
const failedAvatars = new Map<string, number>();
const avatarListeners = new Set<() => void>();

export function recordFailedAvatar(src: string, now = Date.now()) {
  failedAvatars.set(src, now);
  for (const listener of avatarListeners) listener();
}

export function avatarFailed(src: string, now = Date.now()): boolean {
  const at = failedAvatars.get(src);
  if (at === undefined) return false;
  if (now - at < FAILED_AVATAR_MS) return true;
  // Past its hold: dropped, so the record never outgrows the addresses that failed lately.
  failedAvatars.delete(src);
  return false;
}

export function subscribeFailedAvatars(listener: () => void) {
  avatarListeners.add(listener);
  return () => void avatarListeners.delete(listener);
}

/**
 * A row's small avatar, decorative: the handle beside it names the person or community. It sits
 * inside that link, so it opens the same page and stays with the handle. A picture that failed
 * here or on another row shows the initial instead. The post page's byline draws the same one.
 */
export function RowAvatar({ src, initial }: { src: string | null; initial: string }) {
  const gone = useSyncExternalStore(
    subscribeFailedAvatars,
    () => src !== null && avatarFailed(src),
    () => false,
  );
  return (
    <Avatar.Root size="sm" className="pb-post__avatar" aria-hidden="true">
      {src && !gone && <Avatar.Image src={src} alt="" loading="lazy" decoding="async" onError={() => recordFailedAvatar(src)} />}
      <Avatar.Fallback>{initial}</Avatar.Fallback>
    </Avatar.Root>
  );
}
