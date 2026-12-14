import { MUXUI_DEFAULT_LABELS } from '@peblish/ui/locale';
import { expect, test } from 'vitest';
import { catalogues } from '../registry/i18n.gen.ts';
import { muxLabels } from '../shell/labels.ts';
import { translatePlural } from './translate.ts';

// The two catalogues lane UI owns are complete in both languages, with every plural key's forms.
test.each(['shell', 'ui'] as const)('the %s catalogue has the same keys in en and de', (area) => {
  expect(Object.keys(catalogues[area].de).sort()).toEqual(Object.keys(catalogues[area].en).sort());
});

test('plural messages pick their form by the locale and format the count', () => {
  expect(translatePlural('en-US', 'ui', 'post.comments', 1)).toBe('1 comment');
  expect(translatePlural('en-US', 'ui', 'post.comments', 1234)).toBe('1,234 comments');
  expect(translatePlural('de-DE', 'ui', 'post.comments', 1)).toBe('1 Kommentar');
  expect(translatePlural('de-DE', 'ui', 'post.comments', 0)).toBe('0 Kommentare');
});

// Mux UI's own strings (shell/labels.ts): each `mux.<key>` is a Mux label whose English is Mux's default, so the
// German beside it translates what Mux shows. A changed default fails here, to have its German checked.
test('the ui catalogue’s mux.* entries are Mux labels, in English as Mux writes them', () => {
  const defaults: Record<string, unknown> = MUXUI_DEFAULT_LABELS;
  const english = Object.entries(catalogues.ui.en).filter(([key]) => key.startsWith('mux.'));
  expect(english.length).toBeGreaterThan(0);
  for (const [key, value] of english) expect(value, key).toBe(defaults[key.slice('mux.'.length)]);
});

test('Mux gets one German table, kept between renders, and none for English', () => {
  expect(muxLabels('en-US')).toBeUndefined();
  const german = muxLabels('de-DE');
  expect(german?.dialogClose).toBe('Dialog schließen');
  expect(muxLabels('de-DE')).toBe(german);
});
