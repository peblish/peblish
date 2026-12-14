import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { landed, signIn } from '../auth/support.ts';
import { cookieHeader } from '../support/cookies.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The Atom feeds of Home, Local, a community and a person: each address answers a well-formed Atom
// document that may be cached for five minutes, a repeat with its validator answers 304, a signed-in
// 16+ request with Show always gets the very same document (no flagged post), the pages link to their
// feed in the head, and an unknown community or person has none. Invented people and communities
// (seed-cards.ts), a fresh world per run. The server keeps no document itself here (playwright.config.ts).
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');

type Seed = {
  password: string;
  people: { viewer: string; juniper: string };
  communities: { nighttrains: string; tidepools: string; latenight: string };
  posts: { vienna: string; flagged: string; flaggedCommunity: string };
};

let seed: Seed;
test.beforeAll(() => {
  const out = execFileSync('node', ['packages/core/src/testing/seed-cards.ts', 'e2e'], {
    cwd: join(import.meta.dirname, '../..'),
    encoding: 'utf8',
  });
  seed = JSON.parse(out) as Seed;
});

const ATOM = 'http://www.w3.org/2005/Atom';

/** The four addresses, each with the page that links to it. */
const feeds = () => [
  { page: '/', feed: '/feed.atom' },
  { page: '/local', feed: '/local/feed.atom' },
  { page: `/c/${seed.communities.nighttrains}`, feed: `/c/${seed.communities.nighttrains}/feed.atom` },
  { page: `/u/${seed.people.juniper}`, feed: `/u/${seed.people.juniper}/feed.atom` },
];

/** The document as a browser's XML parser reads it: whether it is well formed, and its entries' ids and links. */
async function parsed(page: Page, xml: string) {
  return page.evaluate(
    ([text, ns]) => {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const root = doc.documentElement;
      return {
        wellFormed: doc.getElementsByTagName('parsererror').length === 0,
        root: `${root.namespaceURI} ${root.localName}`,
        self: root.querySelector(':scope > link[rel="self"]')?.getAttribute('href') ?? null,
        entries: [...doc.getElementsByTagNameNS(ns, 'entry')].map((entry) => ({
          id: entry.getElementsByTagNameNS(ns, 'id')[0]?.textContent ?? '',
          link: entry.getElementsByTagNameNS(ns, 'link')[0]?.getAttribute('href') ?? '',
        })),
      };
    },
    [xml, ATOM] as const,
  );
}

async function fetchFeed(request: APIRequestContext, path: string, headers: Record<string, string> = {}) {
  const response = await request.get(path, { headers, maxRedirects: 0 });
  return { response, body: response.status() === 200 ? await response.text() : '' };
}

test('each address answers a well-formed Atom document, cached publicly for five minutes, with no cookie set', async ({
  page,
  request,
}) => {
  await page.goto('about:blank');
  for (const { feed } of feeds()) {
    const { response, body } = await fetchFeed(request, feed);
    expect(response.status(), feed).toBe(200);
    expect(response.headers()['content-type'], feed).toBe('application/atom+xml; charset=utf-8');
    expect(response.headers()['cache-control'], feed).toBe('public, max-age=300');
    expect(response.headers()['etag'], feed).toMatch(/^W\/"[\w-]+"$/);
    expect(response.headers()['set-cookie'], feed).toBeUndefined();
    const doc = await parsed(page, body);
    expect(doc.wellFormed, feed).toBe(true);
    expect(doc.root).toBe(`${ATOM} feed`);
    expect(doc.self).toMatch(new RegExp(`^https?://[^/]+${feed.replace(/[.]/g, '\\.')}$`));
    // The seed's post is seconds old, so it is on every one of these four.
    const vienna = doc.entries.find((entry) => entry.link.endsWith(`/post/${seed.posts.vienna}`));
    expect(vienna, `${feed} lists the seeded post`).toBeDefined();
    for (const entry of doc.entries) expect(entry.link).toMatch(/^https?:\/\//);
  }
});

test('a repeat with the validator answers 304, and is never indexed', async ({ request }) => {
  for (const { feed } of feeds()) {
    const first = await fetchFeed(request, feed);
    expect(first.response.headers()['x-robots-tag'], feed).toBe('noindex');
    const etag = first.response.headers()['etag']!;
    const repeat = await request.get(feed, { headers: { 'if-none-match': etag } });
    // Home and Local may have gained a post from another spec in between: then the new document, with its own validator.
    if (repeat.status() === 200) {
      expect(repeat.headers()['etag'], feed).not.toBe(etag);
      continue;
    }
    expect(repeat.status(), feed).toBe(304);
    expect(repeat.headers()['etag'], feed).toBe(etag);
    expect(await repeat.text(), feed).toBe('');
  }
});

test('a signed-in, 16+ request with Show always gets the signed-out document, without the flagged posts', async ({ page, request }) => {
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${seed.people.viewer}`, seed.password);
  await landed(page, '/');
  // The browser's cookies sent as they are (cookieHeader, as the session's is Secure): the session (the seeded
  // viewer declared 16+) and Hide NSFW at Show always, so a page would list both flagged posts to this reader.
  await page.context().addCookies([{ name: 'peblish_nsfw', value: 'show', url: page.url() }]);
  const cookie = await cookieHeader(page.context());
  expect(cookie).toContain('peblish_nsfw=show');
  // The header signs a request in: a signed-out one is sent to sign in.
  expect((await request.get('/settings/account', { headers: { cookie }, maxRedirects: 0 })).status()).toBe(200);
  // And this reader is shown the flagged community's post, which a signed-out reader is not, so a feed that
  // read the session would list it.
  const flaggedPage = `/c/${seed.communities.latenight}`;
  const signedOutPage = await request.get(flaggedPage);
  expect(await signedOutPage.text()).not.toContain(`/post/${seed.posts.flaggedCommunity}`);
  expect(await (await request.get(flaggedPage, { headers: { cookie } })).text()).toContain(`/post/${seed.posts.flaggedCommunity}`);
  const flagged = [seed.posts.flagged, seed.posts.flaggedCommunity].map((id) => `/post/${id}`);
  for (const { feed } of feeds()) {
    // Signed out on either side of the signed-in read: Home and Local may gain a post from another spec, so a
    // pair that differs is read again.
    await expect(async () => {
      const before = (await fetchFeed(request, feed)).body;
      const signedIn = await request.get(feed, { headers: { cookie } });
      const after = (await fetchFeed(request, feed)).body;
      expect(before, `${feed} did not change while it was read`).toBe(after);
      expect(signedIn.status(), feed).toBe(200);
      const links = (await parsed(page, await signedIn.text())).entries.map((entry) => new URL(entry.link).pathname);
      expect(
        links.filter((link) => flagged.includes(link)),
        `${feed} lists no flagged post`,
      ).toEqual([]);
      expect(await signedIn.text(), feed).toBe(before);
    }).toPass({ timeout: 15_000 });
  }
});

test('Home, Local, a community and a person link to their feed in the head; a page without a feed does not', async ({ page }) => {
  for (const { page: path, feed } of feeds()) {
    await page.goto(path);
    const link = page.locator('head link[rel="alternate"][type="application/atom+xml"]');
    await expect(link, path).toHaveCount(1);
    await expect(link, path).toHaveAttribute('href', feed);
    await expect(link, path).toHaveAttribute('title', /\S/);
  }
  await page.goto('/communities');
  await expect(page.locator('head link[type="application/atom+xml"]')).toHaveCount(0);
});

test('an unknown community or person has no feed, which may be cached for a minute', async ({ request }) => {
  for (const path of ['/c/no_such_community_here/feed.atom', '/u/no_such_person_here/feed.atom']) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
    expect(response.headers()['cache-control'], path).toBe('public, max-age=60');
  }
});
