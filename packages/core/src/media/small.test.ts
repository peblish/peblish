import { expect, test } from 'vitest';
import { smallRendition } from './small.ts';

test.each([
  ['https://lemmy.test/pictrs/image/abc-123.png', 'https://lemmy.test/pictrs/image/abc-123.png?format=webp&thumbnail=96'],
  ['https://img.test:8443/pictrs/image/a.webp', 'https://img.test:8443/pictrs/image/a.webp?format=webp&thumbnail=96'],
  ['http://lemmy.test/pictrs/image/a.jpeg', 'http://lemmy.test/pictrs/image/a.jpeg?format=webp&thumbnail=96'],
  ['https://lemmy.test/api/v4/image/abc.png', 'https://lemmy.test/api/v4/image/abc.png?max_size=96'],
  // A query of its own is kept as it is, even the one asked for here.
  ['https://lemmy.test/pictrs/image/a.png?format=webp&thumbnail=256', null],
  ['https://lemmy.test/pictrs/image/a.png?', null],
  ['https://lemmy.test/pictrs/image/a.png#x', null],
  // Deeper, shallower and other paths.
  ['https://lemmy.test/pictrs/image/a/b.png', null],
  ['https://lemmy.test/pictrs/image/', null],
  ['https://lemmy.test/pictrs/image/a.png/', null],
  ['https://lemmy.test/x/pictrs/image/a.png', null],
  ['https://lemmy.test/api/v4/image/a/b.png', null],
  ['https://piefed.test/static/media/users/ab/cd/a.webp', null],
  ['https://mastodon.test/system/accounts/avatars/1/original/a.png', null],
  // A space or control character, which the URL parser would tidy away.
  ['https://lemmy.test/pictrs/image/a.png ', null],
  ['https://lemmy.test/pictrs/image/a.png\n', null],
  ['https://lemmy.test/pictrs/image/a\t.png', null],
  // Not an http or https address.
  ['ftp://lemmy.test/pictrs/image/a.png', null],
  ['/pictrs/image/a.png', null],
] as const)('%s', (url, small) => {
  expect(smallRendition(url)).toBe(small);
  // Only ever a query added: the same host and path.
  if (small) expect(small.startsWith(`${url}?`)).toBe(true);
});
