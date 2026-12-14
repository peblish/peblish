// An Atom 1.0 document (RFC 4287) from plain values: pure, so it is unit-tested directly. Every
// text that reaches the document goes through `xmlText`, which drops what XML 1.0 forbids (a
// remote title, body or name may carry U+0000, other control characters or a lone surrogate)
// and escapes the rest, so one bad row never breaks the feed.

export type AtomEntry = {
  /** The post's canonical address (its ActivityPub id): stable however the post is edited. */
  id: string;
  title: string;
  /** The post's page here, absolute. */
  link: string;
  published: string;
  updated: string;
  author: { name: string; uri: string };
  category: { term: string; label: string };
  /** HTML with absolute links and image addresses (absoluteHtml), sent as type="html". */
  html: string;
};

export type AtomFeed = {
  /** The page's address, which names the feed for good. */
  id: string;
  title: string;
  /** The feed's own address. */
  self: string;
  /** The page it lists. */
  page: string;
  entries: AtomEntry[];
};

/** Anything outside XML 1.0's Char production: C0 controls but tab, newline and return, lone surrogates, U+FFFE and U+FFFF. */
const notXml = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** Text for an XML element or a double-quoted attribute: the characters XML cannot hold dropped, the rest escaped. */
export const xmlText = (text: string): string => text.replace(notXml, '').replace(/[&<>"']/g, (char) => escapes[char] ?? char);

/** The same escaping for HTML text or a double-quoted attribute that this module writes itself. */
export const htmlText = xmlText;

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

/**
 * `html` with every href and src made absolute against `base` (the post's page): the renderer writes
 * root-relative image addresses (the media proxy, this instance's media) and same-page footnote links,
 * which a feed reader would resolve against the feed's own address or not at all. Only tags are read
 * (text is escaped, and an escaped attribute value holds no `>`), and in each tag the attributes are
 * walked from the start, one whole `name="value"` at a time, so text inside a value (a title that says
 * `href=`) is never taken for an attribute. The sanitiser writes double-quoted, escaped values only.
 * A value that does not parse as a URL is left out.
 */
export function absoluteHtml(html: string, base: string): string {
  return html.replace(/<[a-z][^>]*>/gi, (tag) =>
    tag.replace(/\s([^\s"'>/=]+)="([^"]*)"/g, (attribute, name: string, value: string) => {
      const key = name.toLowerCase();
      if (key !== 'href' && key !== 'src') return attribute;
      const raw = value.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_entity, entity: string) => entities[entity] ?? '');
      const url = URL.parse(raw, base);
      return url ? ` ${key}="${htmlText(url.href)}"` : '';
    }),
  );
}

/** Whether an If-None-Match header names `etag`, compared weakly (RFC 9110 13.1.2), or is `*`. */
export const matches = (header: string | null, etag: string): boolean =>
  header !== null &&
  header.split(',').some((tag) => {
    const candidate = tag.trim();
    return candidate === '*' || candidate.replace(/^W\//, '') === etag.replace(/^W\//, '');
  });

/** The newest of the entries' times, or the epoch for an empty feed: never the clock, so the same rows give the same bytes. */
const newest = (entries: readonly AtomEntry[]) =>
  entries.reduce((latest, entry) => (Date.parse(entry.updated) > Date.parse(latest) ? entry.updated : latest), new Date(0).toISOString());

function entryXml(entry: AtomEntry): string {
  return [
    '  <entry>',
    `    <id>${xmlText(entry.id)}</id>`,
    `    <title type="text">${xmlText(entry.title)}</title>`,
    `    <link rel="alternate" type="text/html" href="${xmlText(entry.link)}"/>`,
    `    <published>${xmlText(entry.published)}</published>`,
    `    <updated>${xmlText(entry.updated)}</updated>`,
    `    <author><name>${xmlText(entry.author.name)}</name><uri>${xmlText(entry.author.uri)}</uri></author>`,
    `    <category term="${xmlText(entry.category.term)}" label="${xmlText(entry.category.label)}"/>`,
    `    <content type="html">${xmlText(entry.html)}</content>`,
    '  </entry>',
  ].join('\n');
}

/** The whole document, UTF-8. */
export function atomXml(feed: AtomFeed): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${xmlText(feed.id)}</id>`,
    `  <title type="text">${xmlText(feed.title)}</title>`,
    `  <updated>${newest(feed.entries)}</updated>`,
    `  <link rel="self" type="application/atom+xml" href="${xmlText(feed.self)}"/>`,
    `  <link rel="alternate" type="text/html" href="${xmlText(feed.page)}"/>`,
    ...feed.entries.map(entryXml),
    '</feed>',
    '',
  ].join('\n');
}
