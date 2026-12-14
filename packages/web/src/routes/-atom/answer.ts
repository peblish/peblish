import { createHash } from 'node:crypto';
import { publicOrigin } from '@peblish/core/config';
import {
  readSyndication,
  readSyndicationHead,
  type Syndication,
  type SyndicationHead,
  type SyndicationSubject,
} from '@peblish/core/feeds/syndication';
import type { PostPage } from '@peblish/core/posts/read';
import { readSetting } from '@peblish/core/settings/read';
import type { ActorRef } from '@peblish/schema/views';
import { DEFAULT_LOCALE } from '../../i18n/negotiate.ts';
import { translate } from '../../i18n/translate.ts';
import { createMarkdownRenderer, siteMarkdown, type MarkdownRenderer, type SiteMarkdown } from '../../server/markdown.ts';
import { atomPath, communityPath, feedPaths, userPath } from '../../shell/paths.ts';
import { pageTitle } from '../../shell/title.ts';
import { postMedia } from '../post/-page-data.ts';
import { profileTitle } from '../u/$handle/-head.ts';
import { absoluteHtml, atomXml, htmlText, matches, type AtomEntry } from './atom.ts';
import { cacheSeconds, feedCache, subjectKey, type CachedFeed } from './cache.ts';

// The answer of a feed's address (/feed.atom, /local/feed.atom, /c/<name>/feed.atom, /u/<name>/feed.atom):
// the Atom document of core's readSyndication, the same for everyone. No session is read and nothing in
// the answer depends on the request but its validator, so it may be cached anywhere for five minutes, and
// this process keeps the finished document for a minute itself (cache.ts). The validator comes from the
// feed's head (its subject and a stamp of its rows, no words rendered), so a revalidation this process
// holds nothing for costs that cheap read and no render while the feed is unchanged. A change of the
// proxy's key, which changes the address of every proxied picture, is not in it: such a reader keeps
// the old addresses until the feed changes or its cache drops the document. The titles are in
// the site's default language, as the request's own is not asked.

const atomType = 'application/atom+xml; charset=utf-8';
const cacheControl = 'public, max-age=300';

/**
 * Characters of a body's source (Markdown, or a remote post's HTML) that an entry carries whole: a few
 * printed pages. A longer body goes out as its card excerpt and a link to the post, unrendered, so one
 * entry's cost and size stay flat and a document of 30 stays within a few hundred kilobytes.
 */
export const entryBodyMax = 10_000;

/**
 * The documents this process keeps (cache.ts): a minute each, 4 million characters in all (about 8 MB
 * at most, as a few hundred typical feeds). PEBLISH_FEED_CACHE_SECONDS sets the minute, 0 turning it
 * off (the browser specs, which read a feed just after seeding it).
 */
const documents = feedCache({
  lifetimeMs: cacheSeconds(process.env.PEBLISH_FEED_CACHE_SECONDS) * 1000,
  maxCharacters: 4_000_000,
});

/**
 * The document's form, in every validator: raise it with any change to what a document says for the
 * same rows (its markup, an entry's fields, entryBodyMax), so a reader holding the old form is sent the new.
 */
const feedFormat = 1;

/** What a feed's document is made of besides its head: the site's name and origin, and how its pictures are sent. */
export type FeedSite = { origin: string; site: string; media: Pick<SiteMarkdown, 'remoteMedia' | 'deniedDomains'> };

/** The validator of a feed's document, from its head and its site. */
export function feedValidator(subject: SyndicationSubject['kind'], head: SyndicationHead, { origin, site, media }: FeedSite) {
  const pictures = [media.remoteMedia, [...(media.deniedDomains ?? [])].sort()];
  const hash = createHash('sha256').update(JSON.stringify([feedFormat, origin, site, pictures, subject, head.stamp]));
  return `W/"${hash.digest('base64url').slice(0, 32)}"`;
}

/** The page a feed lists, as a path here. */
const pagePath = (subject: SyndicationSubject, actor: ActorRef | null): string =>
  subject.kind === 'home'
    ? feedPaths.home
    : subject.kind === 'local'
      ? feedPaths.local
      : subject.kind === 'community'
        ? communityPath(actor!)
        : userPath(actor!);

/** The feed's title: the page's own, as its tab names it, in the site's default language. */
export function feedTitle(subject: SyndicationSubject['kind'], site: string, actor: ActorRef | null): string {
  if (subject === 'home') return pageTitle(DEFAULT_LOCALE, site, 'feed.home');
  if (subject === 'local') return pageTitle(DEFAULT_LOCALE, site, 'feed.local');
  if (!actor) return site;
  return subject === 'community' ? `${actor.displayName ?? actor.name} · ${site}` : profileTitle(DEFAULT_LOCALE, site, actor);
}

/**
 * The post's body as its page renders it (or, past entryBodyMax, its card excerpt and a link to the post),
 * after its link: the picture itself (through the proxy rule) for an image post, else its http(s) address.
 */
function entryHtml({ view, body }: PostPage, renderer: MarkdownRenderer): string {
  const content = { kind: 'post', id: view.id, apId: view.apId } as const;
  const source = body?.kind === 'markdown' ? body.source : body?.html;
  const text =
    source !== undefined && source.length > entryBodyMax
      ? `${view.excerpt ? `<p>${htmlText(view.excerpt)}</p>` : ''}<p><a href="${htmlText(view.permalink!)}">${htmlText(translate(DEFAULT_LOCALE, 'feeds', 'atom.more'))}</a></p>`
      : body?.kind === 'markdown'
        ? renderer.render(body.source, { idPrefix: view.id, content }).html
        : body
          ? renderer.sanitize(body.html, { baseUrl: body.baseUrl, content }).html
          : '';
  const { image } = postMedia(view, renderer);
  const link = image
    ? `<p><img src="${htmlText(image)}" alt=""></p>`
    : view.url && /^https?:\/\//i.test(view.url)
      ? `<p><a href="${htmlText(view.url)}">${htmlText(view.url)}</a></p>`
      : '';
  return absoluteHtml(link + text, view.permalink!);
}

function entryOf(page: PostPage, origin: string, renderer: MarkdownRenderer): AtomEntry {
  const { view } = page;
  return {
    id: view.apId,
    title: view.title,
    link: view.permalink!,
    published: view.publishedAt,
    updated: view.editedAt ?? view.publishedAt,
    author: { name: view.author.displayName || `@${view.author.handle}`, uri: `${origin}${userPath(view.author)}` },
    category: { term: view.community.handle, label: view.community.displayName ?? view.community.name },
    html: entryHtml(page, renderer),
  };
}

/** The document for a found feed, in the site's name and through its renderer (answer.test.ts gives its own). */
export function feedDocument(
  subject: SyndicationSubject,
  found: Pick<Syndication, 'actor' | 'posts'>,
  { origin, site, renderer }: { origin: string; site: string; renderer: MarkdownRenderer },
): string {
  const page = `${origin}${pagePath(subject, found.actor)}`;
  return atomXml({
    id: page,
    title: feedTitle(subject.kind, site, found.actor),
    self: `${origin}${atomPath(pagePath(subject, found.actor))}`,
    page,
    entries: found.posts.map((post) => entryOf(post, origin, renderer)),
  });
}

/** The site as a feed's document and validator read it, once per request. */
async function siteOf(origin: string): Promise<FeedSite & { media: SiteMarkdown }> {
  const [name, media] = await Promise.all([readSetting('site.name'), siteMarkdown()]);
  return { origin, site: name || new URL(origin).host, media };
}

/** The document of a feed and its validator, both from one read; null for a feed that is not found. */
async function render(subject: SyndicationSubject, origin: string): Promise<CachedFeed | null> {
  const [found, site] = await Promise.all([readSyndication(subject), siteOf(origin)]);
  if (!found) return null;
  const xml = feedDocument(subject, found, { origin, site: site.site, renderer: await createMarkdownRenderer(site.media) });
  return { xml, etag: feedValidator(subject.kind, found, site) };
}

// Cached as briefly as the document is here, so a new community or person is not missing for long.
const notFound = () =>
  new Response('not found\n', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=60' },
  });

// Never indexed: the pages it lists are, where their community or person allows it (their own noindex).
const headersOf = (etag: string) => ({ 'cache-control': cacheControl, etag, 'x-robots-tag': 'noindex', vary: 'Accept-Encoding' });

/** The answer of a feed's address: the document, a 304 for a request that already holds it, or a plain 404. */
export async function answerFeed(request: Request, subject: SyndicationSubject): Promise<Response> {
  const origin = publicOrigin();
  if (!origin) throw new Error('PUBLIC_ORIGIN is not set; a feed needs absolute addresses');
  const key = subjectKey(subject, new URL(origin).host);
  const held = request.headers.get('if-none-match');
  // A revalidation with nothing kept here reads the head alone, and renders only a feed that changed.
  if (held && !documents.get(key)) {
    const [head, site] = await Promise.all([readSyndicationHead(subject), siteOf(origin)]);
    if (!head) return notFound();
    const etag = feedValidator(subject.kind, head, site);
    if (matches(held, etag)) return new Response(null, { status: 304, headers: headersOf(etag) });
  }
  const feed = await documents.load(key, () => render(subject, origin));
  if (!feed) return notFound();
  const headers = headersOf(feed.etag);
  if (matches(held, feed.etag)) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : feed.xml, { headers: { ...headers, 'content-type': atomType } });
}
