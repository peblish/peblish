import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandPacks } from '@peblish/schema/site-settings';
import { expect, test } from 'vitest';
import { brandPack } from '../brand/packs.ts';
import { rootThemeAttributes } from './root.tsx';

test("<html> names the brand pack's theme only when site.brand sets a pack", () => {
  expect(rootThemeAttributes('system', 'feddit')).toEqual({
    'data-muxui-color-scheme': 'light',
    'data-scheme': 'system',
    'data-muxui-theme': 'feddit',
  });
  expect(rootThemeAttributes('black', '')).toEqual({ 'data-muxui-color-scheme': 'dark', 'data-scheme': 'dark' });
});

test("each pack's theme name is the one its theme.json and compiled theme.css are for", () => {
  for (const id of brandPacks) {
    const folder = join(import.meta.dirname, '../brand', id);
    const { theme } = brandPack(id)!;
    expect(JSON.parse(readFileSync(join(folder, 'theme.json'), 'utf8')).id).toBe(`muxui:theme:${theme}`);
    expect(readFileSync(join(folder, 'theme.css'), 'utf8')).toContain(`[data-muxui-theme='${theme}']`);
  }
});
