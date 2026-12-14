import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { customCodeApplies } from './custom-code-pages.ts';

// Which pages custom code reaches, decided on the matched route chain (root first), as the router matches it.

/** Every route id the generated tree has, read from its text (the tree itself needs the app's Vite plugins). */
const routeIds = [
  ...new Set(
    [
      ...(readFileSync(join(import.meta.dirname, '../routeTree.gen.ts'), 'utf8')
        .match(/interface FileRoutesById \{([\s\S]*?)\n\}/)?.[1]
        ?.matchAll(/'([^']+)':/g) ?? []),
    ].map(([, id]) => id!),
  ),
];
/** A route and the layouts above it, as a match chain: '/admin/settings/' is ['__root__', '/admin', '/admin/settings/']. */
const chain = (id: string) => ['__root__', ...routeIds.filter((layout) => layout !== id && id.startsWith(`${layout}/`)), id];

test('every admin, sign-in, sign-up, invite and credentials page is left out, and nothing else', () => {
  expect(routeIds.length).toBeGreaterThan(50);
  const left = routeIds.filter((id) => !customCodeApplies(chain(id))).sort();
  expect(left).toEqual(
    [
      '/admin',
      '/admin/admins/',
      '/admin/bans/',
      '/admin/custom-code/',
      '/admin/media/',
      '/admin/pages/',
      '/admin/pages/$slug/$language',
      '/admin/peers/',
      '/admin/registration/',
      '/admin/reports/',
      '/admin/settings/',
      '/admin/sign-in/',
      '/admin/sign-in/google/',
      '/auth',
      '/auth/check',
      '/auth/email',
      '/auth/finish',
      '/auth/google/',
      '/auth/google/return',
      '/auth/password',
      '/auth/reset',
      '/auth/sign-in',
      '/auth/sign-out',
      '/auth/sign-up',
      '/auth/signed-in',
      '/auth/two-factor',
      '/auth/verify',
      '/invite',
      '/invite/$code',
      '/settings/account/',
      '/settings/api-tokens/',
      '/settings/api-tokens/new',
      '/settings/security/',
    ].sort(),
  );
});

test('the pages people read and write on keep it', () => {
  for (const id of [
    '/',
    '/post/$id/',
    '/post/$id/comments/$commentId',
    '/c/$handle/',
    '/u/$handle/',
    '/modlog/',
    '/settings/blocks/',
    '/submit/',
    '/you/',
    '/$slug',
  ])
    expect(customCodeApplies(chain(id)), id).toBe(true);
  // A page that is not found renders under the root alone.
  expect(customCodeApplies(['__root__'])).toBe(true);
  // A missing page under /admin still matches the admin layout.
  expect(customCodeApplies(['__root__', '/admin'])).toBe(false);
});
