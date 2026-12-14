import { atomPath } from '../../shell/paths.ts';

/**
 * The head link that lets a feed reader find a page's Atom feed (answer.ts serves it), titled as the feed is.
 * Only Home, Local, a community and a person have one; a page whose feed would answer 404 leaves it out.
 */
export const atomLink = (title: string, pagePath: string) => ({
  rel: 'alternate',
  type: 'application/atom+xml',
  title,
  href: atomPath(pagePath),
});
