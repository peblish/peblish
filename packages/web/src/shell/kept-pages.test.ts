import { expect, test } from 'vitest';
import { changes, readsOnlyHeaders } from './kept-pages.ts';

const here = 'https://site.test/c/news';
const fn = 'https://site.test/_serverFn/abc';

test('a call to a server function marked readsOnly is not a change; any other POST to the app is', () => {
  expect(changes(fn, { method: 'POST', headers: new Headers(readsOnlyHeaders) }, here)).toBe(false);
  expect(changes(new Request(fn, { method: 'POST', headers: readsOnlyHeaders }), undefined, here)).toBe(false);
  expect(changes(fn, { method: 'POST', headers: { 'content-type': 'application/json' } }, here)).toBe(true);
  expect(changes('/c/news/join', { method: 'post' }, here)).toBe(true);
});

test('a GET, another site, and the post page’s visit are not changes', () => {
  expect(changes('/_serverFn/abc', undefined, here)).toBe(false);
  expect(changes('https://elsewhere.test/inbox', { method: 'POST' }, here)).toBe(false);
  expect(changes('/post/1/visit', { method: 'POST' }, here)).toBe(false);
});
