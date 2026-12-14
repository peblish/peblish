import { commentPath, postPath } from '../../shell/paths.ts';

/**
 * The ban panel the post page (or the comment's own page) draws for `personId`, opened by its address
 * (modlog/-ui/panels.tsx): a person card's Ban, for the post or comment the card was opened from. Its own
 * module, so the card's code takes it without the server's summary mapping (cards.ts).
 */
export function banHref(at: { post: string; comment?: string | undefined }, personId: string): string {
  const page = at.comment ? commentPath(at.post, at.comment) : postPath(at.post);
  return `${page}?${new URLSearchParams({ modFor: `ban:${personId}` })}#mod-ban-${at.comment ?? at.post}`;
}
