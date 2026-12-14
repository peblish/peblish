import { expect, test } from 'vitest';
import { catalogues } from '../../../../../registry/i18n.gen.ts';
import { asCommentError, commentErrors, errorKey } from './errors.ts';

test('every code the comment forms show has a message in en and de', () => {
  for (const code of commentErrors) {
    for (const language of ['en', 'de'] as const)
      expect(catalogues.comments[language][errorKey(code)], `${code} in ${language}`).toBeTruthy();
  }
});

test('posting paused for the site is its own message, not the generic one', () => {
  expect(asCommentError('site.disabled')).toBe('site.disabled');
  expect(catalogues.comments.en[errorKey('site.disabled')]).toMatch(/paused/);
});
