import { describe, expect, test } from 'vitest';
import { absoluteHtml, atomXml, matches, xmlText, type AtomEntry } from './atom.ts';

// The Atom serialiser: what XML 1.0 cannot hold is dropped and the rest escaped, so a remote row
// with a NUL, a control character or a lone surrogate leaves the document well formed; and every
// link and image address in an entry's HTML is absolute.

const base = 'https://feddit.test/post/01a2689c-5267-70c9-8467-6d8cce3e9ede';

const entry = (overrides: Partial<AtomEntry> = {}): AtomEntry => ({
  id: 'https://lemmy.test/post/1',
  title: 'A title',
  link: base,
  published: '2026-12-01T10:00:00.000Z',
  updated: '2026-12-02T10:00:00.000Z',
  author: { name: 'Juniper', uri: 'https://feddit.test/u/juniper' },
  category: { term: 'news', label: 'News' },
  html: '<p>Hello</p>',
  ...overrides,
});

describe('xmlText', () => {
  test('escapes markup and quotes', () => {
    expect(xmlText(`<a href="x">Tom & 'Jerry'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; &apos;Jerry&apos;&lt;/a&gt;');
  });

  test('drops what XML 1.0 forbids and keeps tab, newline, return and characters beyond the BMP', () => {
    const lone = String.fromCharCode(0xd800);
    expect(xmlText(`a\u0000b\u0001c\u001fd\u007f${lone}￾￿\t\n\r😀`)).toBe('abcd\u007f\t\n\r😀');
  });
});

describe('absoluteHtml', () => {
  test('resolves root-relative addresses and fragments against the post, and keeps absolute ones', () => {
    const html =
      '<p><img src="/media/proxy/sig/abc?x=1&amp;y=2" alt="a"><a href="#fn1">1</a><a href="https://example.com/a?b=1&amp;c=2" rel="nofollow">x</a></p>';
    expect(absoluteHtml(html, base)).toBe(
      `<p><img src="https://feddit.test/media/proxy/sig/abc?x=1&amp;y=2" alt="a"><a href="${base}#fn1">1</a><a href="https://example.com/a?b=1&amp;c=2" rel="nofollow">x</a></p>`,
    );
  });

  test('leaves text that looks like an attribute alone', () => {
    expect(absoluteHtml('<p>write href="/x" here</p>', base)).toBe('<p>write href="/x" here</p>');
  });

  test('reads each attribute whole, so a title or alt that spells out an attribute is left as it is', () => {
    expect(absoluteHtml('<a href="https://example.com/" title="see href=" rel="nofollow">x</a>', base)).toBe(
      '<a href="https://example.com/" title="see href=" rel="nofollow">x</a>',
    );
    expect(absoluteHtml('<img alt="a src=&quot;/x&quot; b" src="/media/1.png" title=" href=">', base)).toBe(
      '<img alt="a src=&quot;/x&quot; b" src="https://feddit.test/media/1.png" title=" href=">',
    );
    expect(absoluteHtml('<a title="src="  href="#fn1">1</a>', base)).toBe(`<a title="src="  href="${base}#fn1">1</a>`);
  });

  test('no address in the output is relative', () => {
    const out = absoluteHtml('<a href="/c/news">!news</a> <img src="/media/1.png"> <a href="#top">top</a>', base);
    for (const [, value] of out.matchAll(/(?:href|src)="([^"]*)"/g)) expect(value).toMatch(/^https:\/\//);
  });
});

describe('atomXml', () => {
  test('a feed with its links and one entry, every value escaped', () => {
    const xml = atomXml({
      id: 'https://feddit.test/',
      title: 'Home · Feddit',
      self: 'https://feddit.test/feed.atom',
      page: 'https://feddit.test/',
      entries: [entry({ title: 'Bad\u0000 <title> & more', html: '<p>A&amp;B</p>' })],
    });
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">')).toBe(true);
    expect(xml).toContain('<link rel="self" type="application/atom+xml" href="https://feddit.test/feed.atom"/>');
    expect(xml).toContain('<link rel="alternate" type="text/html" href="https://feddit.test/"/>');
    expect(xml).toContain('<title type="text">Bad &lt;title&gt; &amp; more</title>');
    expect(xml).toContain('<content type="html">&lt;p&gt;A&amp;amp;B&lt;/p&gt;</content>');
    expect(xml).toContain('<category term="news" label="News"/>');
    expect(xml).not.toContain('\u0000');
  });

  test('updated is the newest entry, and the epoch for an empty feed, never the clock', () => {
    const feed = { id: 'i', title: 't', self: 's', page: 'p' };
    expect(atomXml({ ...feed, entries: [] })).toContain('<updated>1970-01-01T00:00:00.000Z</updated>');
    const two = atomXml({ ...feed, entries: [entry(), entry({ updated: '2026-12-05T00:00:00.000Z' })] });
    expect(two.split('\n')[4]).toBe('  <updated>2026-12-05T00:00:00.000Z</updated>');
  });
});

test('If-None-Match matches weakly, in a list, or as *', () => {
  expect(matches('W/"abc"', 'W/"abc"')).toBe(true);
  expect(matches('"abc"', 'W/"abc"')).toBe(true);
  expect(matches('"x", W/"abc"', 'W/"abc"')).toBe(true);
  expect(matches('*', 'W/"abc"')).toBe(true);
  expect(matches('W/"abd"', 'W/"abc"')).toBe(false);
  expect(matches(null, 'W/"abc"')).toBe(false);
});
