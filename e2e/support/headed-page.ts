import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test, type APIRequestContext } from '@playwright/test';

/**
 * A page whose name is a heading in the page, which the shell's default bar shows only once that heading has
 * scrolled under it: a community's (the first the directory lists). A page whose name is no part of its content
 * (a settings tab, a form, /about) has it in the bar from the start. Seeds a community first (seed-b1.ts e2e), so a
 * fresh database has one to list, and skips against BASE_URL, where there is no database to seed. Call it in a test.
 */
export async function headedPage(request: APIRequestContext): Promise<string> {
  test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
  execFileSync('node', ['packages/core/src/testing/seed-b1.ts', 'e2e'], { cwd: join(import.meta.dirname, '../..'), encoding: 'utf8' });
  const html = await (await request.get('/communities')).text();
  const path = /href="(\/c\/[^"/?#]+)"/.exec(html)?.[1];
  if (!path) throw new Error('/communities lists no community after the seed');
  return path;
}
