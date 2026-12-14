import { expect, test } from '@playwright/test';
import { gotoHydrated } from '../support/route-marker.ts';
import { signIn, unique } from './support.ts';

// The sign-in limit counts in the lane database's throttles, which several seeds empty (seed-a.ts, seed-comm.ts and
// others): beside a parallel spec that runs one, the count starts over mid-way. So it is a serial spec.
test.skip(Boolean(process.env.BASE_URL), 'counts against the lane database, whose throttles the global setup empties');

// Six sign-ins from one address would leave little of its budget for the specs that sign in from 127.0.0.1
// (the web server trusts X-Forwarded-For in e2e, playwright.config.ts). This address is documentation space (RFC 5737).
test.use({ extraHTTPHeaders: { 'x-forwarded-for': '192.0.2.50' } });

test('five wrong sign-ins for one address typed from one client address, then the sixth is told to wait', async ({ page }) => {
  const nobody = `${unique('nobody')}@example.test`;
  await gotoHydrated(page, '/auth/sign-in');
  const tryOnce = async () => {
    const answer = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/auth/password',
    );
    await signIn(page, nobody, 'not the password');
    return (await answer).status();
  };
  for (let i = 0; i < 5; i++) expect(await tryOnce()).toBe(400);
  expect(await tryOnce()).toBe(429);
  await expect(page.getByRole('alert')).toHaveText('Too many attempts. Wait a few minutes and try again.');
});
