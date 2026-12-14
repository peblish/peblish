import { isImageContentType } from '@peblish/core/media/image-src';
import type { ImageContent } from '@peblish/core/media/image-src';
import type { ProxyOptions } from '@peblish/core/media/proxy-url';
import type { PostView } from '@peblish/schema/views';
import { avatarInitial } from '@peblish/ui/components/avatar-initial.ts';
import { neutraliseBidi } from '@peblish/ui/components/handle';

/**
 * One post of a page: the view, the picture the card may load and the author's and the community's
 * avatars (all already through the proxy rule), and the initial each avatar shows without a picture.
 */
export type FeedItem = {
  post: PostView;
  thumbnailSrc: string | null;
  authorAvatarSrc: string | null;
  authorInitial: string;
  communityAvatarSrc: string | null;
  communityInitial: string;
};

/** The address up to the host, or null when it is not an absolute one. */
function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * A post for the page data. The card draws `thumbnailSrc` and the two avatars (`image` is the
 * renderer's resolver: own-origin path, signed proxy URL or null), so no picture address goes into
 * the page. An image post's `url` is the picture itself and is cut to its origin: the card still
 * marks the post as an image and prints the host it already prints for any link, and the
 * remote path and query stay on the server. The initial is worked out here, on the server, from
 * the name the profile page uses (avatar-initial.ts says why not in the browser). The avatars are
 * asked for with the avatar mark, so the proxy serves a small copy or refuses a large picture
 * (the row then shows the initial); the thumbnail never is.
 *
 * `pinned` is whether the row shows Pinned, as `featured` in the page's copy: where the list itself pins (Home and
 * Local a site pin). Left out, it is the post's pin in its community, as a community page and every other list show.
 */
export function feedItem(
  post: PostView,
  image: (url: string | null, content: ImageContent, options?: ProxyOptions) => string | null,
  pinned = post.featured,
): FeedItem {
  const isImage = isImageContentType(post.urlContentType);
  const { author, community } = post;
  return {
    post: {
      ...post,
      thumbnailUrl: null,
      authorIconUrl: null,
      communityIconUrl: null,
      url: isImage && post.url ? originOf(post.url) : post.url,
      featured: pinned,
    },
    thumbnailSrc: image(post.thumbnailUrl ?? (isImage ? post.url : null), { kind: 'post', id: post.id, apId: post.apId }),
    authorAvatarSrc: image(post.authorIconUrl, { kind: 'actor', id: author.id, apId: author.apId }, { avatar: true }),
    authorInitial: avatarInitial(neutraliseBidi(author.displayName || author.name, ''), '?'),
    communityAvatarSrc: image(post.communityIconUrl, { kind: 'actor', id: community.id, apId: community.apId }, { avatar: true }),
    communityInitial: avatarInitial(neutraliseBidi(community.displayName || community.name, ''), '?'),
  };
}
