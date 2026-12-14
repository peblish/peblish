import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Notice } from './notice.tsx';

test("a notice is Mux's inline Banner with its tone, role, icon, title, body and action", () => {
  const html = renderToStaticMarkup(
    <Notice tone="danger" role="alert" title="Could not save" action={<a href="/retry">Retry</a>}>
      The name is taken.
    </Notice>,
  );
  expect(html).toMatch(/^<div role="alert" class="muxui-banner" data-muxui-placement="inline" data-muxui-tone="danger"/);
  expect(html).toContain('muxui-banner__icon');
  expect(html).toContain('lucide-circle-alert');
  expect(html).toContain('<div class="muxui-banner__title">Could not save</div>');
  expect(html).toContain('<div class="muxui-banner__message">The name is taken.</div>');
  expect(html).toContain('<div class="muxui-banner__actions"><a href="/retry">Retry</a></div>');
});

test('without a role or title it is a neutral block that is never a region', () => {
  const html = renderToStaticMarkup(<Notice>Saved.</Notice>);
  expect(html).not.toContain('role=');
  expect(html).not.toContain('aria-label');
  expect(html).toContain('data-muxui-tone="neutral"');
  expect(html).toContain('lucide-info');
  expect(html).not.toContain('muxui-banner__title');
  expect(html).not.toContain('muxui-banner__actions');
  expect(
    renderToStaticMarkup(
      <Notice tone="success" role="status">
        Saved.
      </Notice>,
    ),
  ).toMatch(/role="status".*lucide-circle-check/);
  expect(renderToStaticMarkup(<Notice tone="warning">Check.</Notice>)).toContain('lucide-triangle-alert');
});

test('native attributes and the class name reach the banner', () => {
  const html = renderToStaticMarkup(
    <Notice id="n" className="wide" data-testid="notice" aria-describedby="note">
      Saved.
    </Notice>,
  );
  expect(html).toMatch(/^<div id="n" data-testid="notice" aria-describedby="note" class="muxui-banner wide"/);
});
