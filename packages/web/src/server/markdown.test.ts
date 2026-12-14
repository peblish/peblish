import { expect, test } from 'vitest';
import { proxyUrlBuilder, verifyProxyPath } from '@peblish/core/media/proxy-url';
import { createMarkdownRenderer } from './markdown.ts';

const site = { origin: 'https://feddit.example', remoteMedia: true };
const images = '![own](https://feddit.example/media/a.png) ![remote](https://img.example/b.png)';

test('each body renders once per renderer, keyed by its content and options', async () => {
  const md = await createMarkdownRenderer(site);
  expect(md.render('**hi**')).toBe(md.render('**hi**'));
  expect(md.render('x[^1]\n\n[^1]: y', { idPrefix: 'a' })).not.toBe(md.render('x[^1]\n\n[^1]: y', { idPrefix: 'b' }));
  expect(md.sanitize('<p>hi</p>')).toBe(md.sanitize('<p>hi</p>'));
  expect((await createMarkdownRenderer(site)).render('**hi**')).not.toBe(md.render('**hi**'));
});

test('own images load inline as a path on this host; remote ones go through the proxy, or show as links without it', async () => {
  const link = '<a href="https://img.example/b.png" rel="noopener noreferrer nofollow ugc">remote</a>';
  expect((await createMarkdownRenderer(site)).render(images).html).toBe(
    `<p><img src="/media/a.png" alt="own" loading="lazy"> ${link}</p>\n`,
  );
  const proxy = (url: string) => `/media/proxy?url=${encodeURIComponent(url)}`;
  expect((await createMarkdownRenderer({ ...site, proxy })).render(images).html).toContain(
    '<img src="/media/proxy?url=https%3A%2F%2Fimg.example%2Fb.png" alt="remote" loading="lazy">',
  );
  expect(
    (await createMarkdownRenderer({ ...site, proxy, remoteMedia: false })).sanitize('<img src="https://img.example/b.png" alt="remote">')
      .html,
  ).toBe(link);
});

test('an image on a peer whose media is denied shows as a link, like remote media switched off; other hosts still load', async () => {
  const proxy = (url: string) => `/media/proxy?url=${encodeURIComponent(url)}`;
  const md = await createMarkdownRenderer({ ...site, proxy, deniedDomains: ['quarantined.example'] });
  expect(md.image('https://quarantined.example/a.png')).toBeNull();
  expect(md.image('https://cdn.quarantined.example/a.png')).toBeNull();
  expect(md.image('https://notquarantined.example/a.png')).toBe('/media/proxy?url=https%3A%2F%2Fnotquarantined.example%2Fa.png');
  expect(md.image('https://feddit.example/media/a.png')).toBe('/media/a.png');
  expect(md.render('![x](https://quarantined.example/a.png)').html).toContain('<a href="https://quarantined.example/a.png"');
});

test('image() signs the avatar mark only when asked to, and a body image is never marked', async () => {
  const key = Buffer.from('m'.repeat(32));
  const md = await createMarkdownRenderer({ ...site, proxy: proxyUrlBuilder(key) });
  const person = { kind: 'actor', id: '0195f0a0-0000-7000-8000-00000000000a', apId: 'https://lemmy.example/u/a' } as const;
  const verify = (path: string | null | undefined) => verifyProxyPath(key, ...(path!.split('/').slice(3) as [string, string]));
  expect(verify(md.image('https://img.example/b.png', person, { avatar: true }))).toMatchObject({ avatar: true });
  expect(verify(md.image('https://img.example/b.png', person))?.avatar).toBeUndefined();
  const src = /src="([^"]+)"/.exec(md.render('![x](https://img.example/b.png)', { content: person }).html)?.[1];
  expect(verify(src)).toMatchObject({ url: 'https://img.example/b.png' });
  expect(verify(src)?.avatar).toBeUndefined();
});
