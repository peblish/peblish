import { expect, test } from 'vitest';
import { customCodeFits, customCodeMaxBytes, customCodeText, utf8Bytes } from './custom-code.ts';

test('utf8Bytes counts as UTF-8 encodes, surrogate pairs and lone surrogates included', () => {
  for (const text of ['', 'a', 'é', '€', '😀', 'a😀é€', '\ud83d', '\ude00x', '<script>ok</script>'])
    expect(utf8Bytes(text), JSON.stringify(text)).toBe(Buffer.byteLength(text, 'utf8'));
});

test('the limit is 256 KB of UTF-8, not of characters', () => {
  expect(customCodeMaxBytes).toBe(262_144);
  expect(customCodeFits('a'.repeat(customCodeMaxBytes))).toBe(true);
  expect(customCodeFits('a'.repeat(customCodeMaxBytes + 1))).toBe(false);
  // Three bytes each: fewer characters than the limit, more bytes.
  expect(customCodeFits('€'.repeat(customCodeMaxBytes / 3 + 1))).toBe(false);
  expect(customCodeFits(`${'€'.repeat((customCodeMaxBytes - 1) / 3)}a`)).toBe(true);
});

test('a posted field keeps everything but CRLF, which becomes LF', () => {
  expect(customCodeText('  <script>\r\n  x()\r\n</script>\n\n')).toBe('  <script>\n  x()\n</script>\n\n');
});
