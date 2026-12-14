import { expect, test } from '@playwright/test';
import { seedAdm } from '../admin/support.ts';
import { boot, laneDatabase, stop } from './boot.ts';

// PEBLISH_CUSTOM_CODE=off (deploy/README.md), the recovery path for custom code that breaks the site: with code
// saved, a server started with it sends none, and no reload flag either; the same database under the server the
// suite runs against (on, the default) sends it. Serial: the saved code reaches every page of that server.
test.skip(Boolean(process.env.BASE_URL), 'starts its own server from packages/web/.output, on the lane database');

const code = {
  header: '<meta name="pb-e2e-off" content="header">',
  footer: '<script>window.__pbOff = 1;</script>',
  css: 'html { --pb-e2e-off: 1; }',
};

test.beforeAll(() => seedAdm('custom-code-set', JSON.stringify(code)));
test.afterAll(() => seedAdm('custom-code-reset'));

test('off sends no custom code to any page; on sends it', async ({ request }) => {
  const on = await (await request.get('/')).text();
  expect(on).toContain(code.header);
  expect(on).toContain(code.footer);
  expect(on).toContain(code.css);
  // The shell's reload flag, as the page data serializes it. A modlog line's customCode names only the field changed.
  const reloadFlag = 'customCode:!0';
  expect(on).toContain(reloadFlag);

  const server = await boot(laneDatabase(), { PEBLISH_CUSTOM_CODE: 'off' });
  try {
    for (const path of ['/', '/modlog', '/communities']) {
      const page = await fetch(`${server.origin}${path}`);
      expect(page.status, path).toBe(200);
      const html = await page.text();
      for (const piece of [code.header, code.footer, code.css, 'pb-custom-css', reloadFlag])
        expect(html, `${path}: ${piece}`).not.toContain(piece);
    }
  } finally {
    await stop(server);
  }
});
