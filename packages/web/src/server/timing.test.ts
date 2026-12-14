import { expect, test } from 'vitest';
import { noteSession, timedRender, withServerTiming } from './timing.ts';

/** A page answer whose session check found `admin` or not, rendered by a timed renderer. */
const page = (admin: boolean | null) =>
  withServerTiming(async () => {
    if (admin !== null) noteSession(2, admin);
    return timedRender(async () => new Response('<p>hi</p>', { headers: { 'content-type': 'text/html' } }))(undefined);
  })(new Request('http://feddit.test/all'));

const dur = String.raw`dur=\d+\.\d`;

test('a signed-in admin is told the parts and the total; anyone else only the total', async () => {
  expect((await page(true)).headers.get('server-timing')).toMatch(
    new RegExp(`^session;${dur}, db;${dur};desc="\\d+ queries", load;${dur}, render;${dur}, total;${dur}$`),
  );
  for (const visitor of [false, null]) expect((await page(visitor)).headers.get('server-timing')).toMatch(new RegExp(`^total;${dur}$`));
});
