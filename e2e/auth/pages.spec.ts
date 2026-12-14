import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { gotoHydrated, recordConsole } from '../support/route-marker.ts';
import { settle } from '../support/states.ts';

// The signed-out pages render in the request's locale, hydrate without a mismatch (dates and
// month names come from Intl in UTC on both sides) and have no axe violations.
const pages = [
  '/auth/sign-in',
  '/auth/password',
  '/auth/check',
  '/auth/email?token=x',
  '/auth/finish',
  '/auth/google?error=google.cancelled',
  '/auth/sign-up?invite=PB-2222-2222',
  '/auth/two-factor',
  '/auth/reset',
  '/auth/reset?token=x',
  '/invite/PB-2222-2222',
];

for (const locale of ['en-US', 'de-DE'] as const) {
  test.describe(locale, () => {
    test.use({ locale, extraHTTPHeaders: { 'Accept-Language': locale } });

    test('lane A pages hydrate cleanly and pass axe', async ({ page }) => {
      // Twelve pages, each through axe.
      test.setTimeout(90_000);
      const log = recordConsole(page);
      for (const path of pages) {
        await gotoHydrated(page, path);
        await expect(page.locator('html'), path).toHaveAttribute('lang', locale);
        // A first visit below 1289px folds the sidebar once hydrated (side-state.ts): axe measures after the fold.
        await settle(page);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
          .analyze();
        expect(results.violations.map(({ id, nodes }) => ({ path, id, targets: nodes.map(({ target }) => target.join(' ')) }))).toEqual([]);
      }
      await page.waitForLoadState('networkidle');
      expect(log.hydrationProblems()).toEqual([]);
      expect(log.problems()).toEqual([]);
    });
  });
}

test('pages under /auth, /invite, /settings and /admin are never cached, redirects included', async ({ request }) => {
  const paths = [
    '/auth/sign-in',
    '/auth/password',
    '/auth/check',
    '/auth/email?token=x',
    '/auth/finish',
    '/auth/google',
    '/auth/two-factor',
    '/auth/reset',
    '/auth/reset?token=x',
    '/auth/sign-up',
    '/invite/PB-2222-2222',
  ];
  // Signed out, the personal pages redirect to sign-in; the redirect is private too.
  const redirects = ['/auth/verify', '/settings/account', '/settings/security', '/admin/registration'];
  for (const path of [...paths, ...redirects]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect([path, response.status()]).toEqual([path, redirects.includes(path) ? 307 : 200]);
    expect([path, response.headers()['cache-control']]).toEqual([path, 'private, no-store']);
  }
  // A group's own path has no page.
  for (const path of ['/auth', '/invite', '/settings', '/admin']) expect([path, (await request.get(path)).status()]).toEqual([path, 404]);
});

test('a sign-in posted from another site is refused, at every step', async ({ request }) => {
  const posts: [string, Record<string, string>][] = [
    ['/auth/sign-in', { identifier: 'nobody@example.test' }],
    ['/auth/password', { identifier: 'nobody@example.test', password: 'not the password' }],
    ['/auth/check', { intent: 'code', code: '123456' }],
    ['/auth/email', { token: 'x.y' }],
    ['/auth/sign-up', { email: 'nobody@example.test' }],
    ['/auth/finish', { invite: 'x', username: 'x', day: '1', month: '1', year: '1990', terms: 'on' }],
    ['/auth/google', {}],
  ];
  for (const [path, form] of posts) {
    const response = await request.post(path, { headers: { origin: 'https://attacker.example' }, form, maxRedirects: 0 });
    expect([path, response.status()]).toEqual([path, 403]);
  }
});
