import { expect, test } from 'vitest';
import { customCodeChange } from './-custom-code.ts';

// A custom code change's modlog row: everyone who sees it learns which field changed; only an admin gets the text.

const row = (changes: Record<string, { before: unknown; after: unknown }>) => ({
  action: 'settings.update',
  details: { changes },
});
const footer = row({ 'custom.footer': { before: '<script>old()</script>', after: '<script>new()</script>' } });

test('the row names its field for anyone; the text before and after goes to an admin on the entry alone', () => {
  for (const single of [true, false]) expect(customCodeChange(footer, { admin: false, single })).toEqual({ field: 'footer' });
  expect(customCodeChange(footer, { admin: true, single: false })).toEqual({ field: 'footer', changes: 'entry' });
  expect(customCodeChange(footer, { admin: true, single: true })).toEqual({
    field: 'footer',
    changes: { before: '<script>old()</script>', after: '<script>new()</script>' },
  });
});

test('every field has its own row; other settings rows are not custom code', () => {
  expect(
    customCodeChange(row({ 'custom.header': { before: '', after: '<meta name="a" content="b">' } }), { admin: false, single: false }),
  ).toEqual({
    field: 'header',
  });
  expect(customCodeChange(row({ 'custom.css': { before: 'a{}', after: '' } }), { admin: true, single: true })).toEqual({
    field: 'css',
    changes: { before: 'a{}', after: '' },
  });
  const admin = { admin: true, single: true };
  expect(customCodeChange(row({ 'site.name': { before: 'A', after: 'B' } }), admin)).toBeUndefined();
  expect(
    customCodeChange(row({ 'custom.css': { before: '', after: 'a{}' }, 'site.name': { before: 'A', after: 'B' } }), admin),
  ).toBeUndefined();
  expect(customCodeChange({ action: 'page.publish', details: {} }, admin)).toBeUndefined();
});
