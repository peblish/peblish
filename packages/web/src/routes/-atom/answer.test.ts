import { proxyUrlBuilder } from '@peblish/core/media/proxy-url';
import type { PostPage } from '@peblish/core/posts/read';
import { describe, expect, test } from 'vitest';
import { createMarkdownRenderer } from '../../server/markdown.ts';
import { posts } from '../kit/-samples.ts';
import { entryBodyMax, feedDocument, feedValidator } from './answer.ts';

// An entry's HTML as feedDocument writes it from a post and its body, with no database: the
// picture of an image post or the address of a link post above the body, only http(s) links,
// and a body past entryBodyMax cut to its card excerpt and a link to the post; and the validator,
// which changes with anything the document is made of.

const origin = 'https://feddit.test';
const site = { origin, remoteMedia: true, proxy: proxyUrlBuilder(Buffer.alloc(32, 7)) };

/** The one entry's content, unescaped as a feed reader reads it. */
async function entryOf(page: Partial<PostPage> & { view: PostPage['view'] }) {
  const renderer = await createMarkdownRenderer(site);
  const xml = feedDocument(
    { kind: 'home' },
    { actor: null, posts: [{ body: null, gate: 'none', moderator: false, ...page }] },
    { origin, site: 'Feddit', renderer },
  );
  const content = /<content type="html">([^<]*)<\/content>/.exec(xml)?.[1] ?? '';
  return content
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

const view = (over: Partial<PostPage['view']> = {}) => ({
  ...posts.link,
  permalink: `${origin}/post/${posts.link.id}`,
  url: null,
  ...over,
});

describe('an entry', () => {
  test('a Markdown body, rendered, with its links absolute', async () => {
    const html = await entryOf({ view: view(), body: { kind: 'markdown', source: 'See [news](/c/news) and *this*.' } });
    expect(html).toBe(
      '<p>See <a href="https://feddit.test/c/news" rel="noopener noreferrer nofollow ugc">news</a> and <em>this</em>.</p>\n',
    );
  });

  test("an image post's picture above the body, through the proxy for a remote one", async () => {
    const html = await entryOf({ view: view({ url: 'https://img.example/a.png', urlContentType: 'image/png' }) });
    expect(html).toMatch(/^<p><img src="https:\/\/feddit\.test\/media\/proxy\/[\w-]+\/[\w-]+" alt=""><\/p>$/);
  });

  test("a link post's address above the body, and none for an address that is not http(s)", async () => {
    expect(await entryOf({ view: view({ url: 'https://example.com/a?b=1&c=2' }) })).toBe(
      '<p><a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a></p>',
    );
    expect(await entryOf({ view: view({ url: 'javascript:alert(1)' }) })).toBe('');
  });

  test(`a body longer than ${entryBodyMax} characters is its excerpt and a link to the post`, async () => {
    const permalink = `${origin}/post/${posts.link.id}`;
    const long = { view: view({ excerpt: 'The start <of> it.' }) };
    const expected = `<p>The start &lt;of&gt; it.</p><p><a href="${permalink}">Read the whole post</a></p>`;
    expect(await entryOf({ ...long, body: { kind: 'markdown', source: 'word '.repeat(entryBodyMax) } })).toBe(expected);
    expect(await entryOf({ ...long, body: { kind: 'html', html: `<p>${'x'.repeat(entryBodyMax)}</p>`, baseUrl: posts.link.apId } })).toBe(
      expected,
    );
    // At the limit, the body itself.
    expect(await entryOf({ ...long, body: { kind: 'markdown', source: 'x'.repeat(entryBodyMax) } })).toContain('x'.repeat(entryBodyMax));
  });
});

describe('the validator', () => {
  test("changes with the feed's stamp, its kind, the site's name, origin and pictures, and only with them", () => {
    const head = { actor: null, stamp: '[null,[]]' };
    const media = { remoteMedia: true, deniedDomains: ['a.example', 'b.example'] };
    const at = { origin, site: 'Feddit', media };
    const validator = feedValidator('home', head, at);
    expect(validator).toMatch(/^W\/"[\w-]+"$/);
    expect(feedValidator('home', { ...head }, { ...at, media: { ...media, deniedDomains: ['b.example', 'a.example'] } })).toBe(validator);
    for (const other of [
      feedValidator('home', { ...head, stamp: '[null,[["a"]]]' }, at),
      feedValidator('local', head, at),
      feedValidator('home', head, { ...at, site: 'Feddit Two' }),
      feedValidator('home', head, { ...at, origin: 'https://other.test' }),
      feedValidator('home', head, { ...at, media: { ...media, remoteMedia: false } }),
      feedValidator('home', head, { ...at, media: { ...media, deniedDomains: ['a.example'] } }),
    ])
      expect(other).not.toBe(validator);
  });
});
