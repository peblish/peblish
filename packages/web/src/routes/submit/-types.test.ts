import { expect, test } from 'vitest';
import { catalogues } from '../../registry/i18n.gen.ts';
import { asComposerError, composerErrors, errorField, errorMessageKey } from './-types.ts';

test('the composer catalogue has the same keys in en and de, and every error code has a message in both', () => {
  expect(Object.keys(catalogues.composer.de).sort()).toEqual(Object.keys(catalogues.composer.en).sort());
  for (const code of composerErrors) {
    const { area, key } = errorMessageKey(code);
    const catalogue: Record<string, Record<string, string>> = catalogues[area];
    for (const language of ['en', 'de']) expect(catalogue[language]?.[key], `${code} in ${language}`).toBeTruthy();
  }
});

test("posting paused has the composer's own message; uploads switched off keeps the media one, beside the image", () => {
  expect(errorMessageKey('site.disabled')).toEqual({ area: 'composer', key: 'error.site.disabled' });
  expect(errorMessageKey('upload.disabled')).toEqual({ area: 'media', key: 'error.upload.disabled' });
  expect([errorField('site.disabled'), errorField('upload.disabled')]).toEqual([null, 'image']);
});

test('a code from the URL is one the composer has a message for, or generic', () => {
  expect(asComposerError('community.banned')).toBe('community.banned');
  expect(asComposerError('mod.moderator_required')).toBe('generic');
  expect(asComposerError('')).toBeUndefined();
  expect(asComposerError(undefined)).toBeUndefined();
});
