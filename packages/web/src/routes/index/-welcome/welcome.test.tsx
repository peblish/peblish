import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { translate } from '../../../i18n/translate.ts';
import { Welcome } from './welcome.tsx';

// The welcome's third reason, both ways: the browser specs see only today's (members cannot start communities
// yet, state.ts), so this draws the other from the same data the loader would send.
vi.mock('../../../i18n/use-translate.ts', () => ({
  useTranslate: () => ({
    locale: 'en',
    t: (area: 'feeds', key: never, params?: Record<string, string>) => translate('en', area, key, params),
  }),
}));
vi.mock('@tanstack/react-router', () => ({ getRouteApi: () => ({ useLoaderData: () => 'Feddit' }) }));

const draw = (third: 'create' | 'read') =>
  renderToStaticMarkup(<Welcome welcome={{ signUp: 'paused', example: 'bread@feddit.test', third }} />);

test('where members may start communities, the third reason says so', () => {
  const html = draw('create');
  expect(html).toContain('Start your own community');
  expect(html).toContain('Bring people together around the topic you love, here on Feddit.');
  expect(html).toContain('lucide-sprout');
  expect(html).not.toContain('Read along');
});

test('otherwise it is reading along without an account', () => {
  const html = draw('read');
  expect(html).toContain('Read along, no account needed');
  expect(html).toContain('lucide-book-open');
  expect(html).not.toContain('Start your own community');
});
