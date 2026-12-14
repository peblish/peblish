import type { PageRow } from '@peblish/core/pages/read';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation } from '../testing.ts';
import { adminCaller, expectScopes, localHandlesStub, memberCaller, refusal, refusedUnlessAdmin } from './_admin-testing.ts';
import { operation as getPage } from './admin-get-page.ts';
import { operation as listPages } from './admin-list-pages.ts';
import { operation as publishPage } from './admin-publish-page.ts';
import { operation as savePage } from './admin-save-page.ts';
import { operation as unpublishPage } from './admin-unpublish-page.ts';

const core = vi.hoisted(() => ({ list: vi.fn(), draft: vi.fn(), tokens: vi.fn(), save: vi.fn(), publish: vi.fn(), unpublish: vi.fn() }));
vi.mock('@peblish/core/pages/read', () => ({ listPages: core.list, readDraft: core.draft, unresolvedTokens: core.tokens }));
vi.mock('@peblish/core/pages/save', () => ({ savePageAs: core.save }));
vi.mock('@peblish/core/pages/publish', () => ({ publishPageAs: core.publish, unpublishPageAs: core.unpublish }));
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: localHandlesStub }));

const rules: PageRow = {
  slug: 'rules',
  language: 'en',
  status: 'changed',
  published: { at: '2026-12-01T10:00:00.000Z', by: 'andrew' },
  edited: { at: '2026-12-02T10:00:00.000Z', by: null },
};
const page = { slug: 'rules', language: 'en' };

beforeEach(() => {
  vi.resetAllMocks();
  core.list.mockImplementation(refusedUnlessAdmin({ pages: [rules] }));
  core.draft.mockImplementation(
    refusedUnlessAdmin({ draft: { title: 'Rules', bodyMd: 'Be kind. {{CONTACT_EMAIL}}', updatedAt: '2026-12-02T10:00:00.000Z' } }),
  );
  core.tokens.mockImplementation(refusedUnlessAdmin({ unresolved: ['{{CONTACT_EMAIL}}'] }));
  core.save.mockImplementation(refusedUnlessAdmin({ saved: true }));
  core.publish.mockImplementation(refusedUnlessAdmin({ revisionId: '019a0000-0000-7000-8000-0000000000c7' }));
  core.unpublish.mockImplementation(refusedUnlessAdmin({}));
});

test('reading needs admin:read, save, publish and unpublish admin:pages', async () => {
  await expectScopes([listPages, getPage], [savePage, publishPage, unpublishPage], 'admin:pages');
});

test('the list, and one page with its draft and what a publish would still find unfilled', async () => {
  expect(await callOperation(listPages, { caller: adminCaller() })).toMatchObject({
    status: 200,
    body: { items: [{ slug: 'rules', status: 'changed', published: { by: 'andrew@feddit.test' }, edited: { by: null } }] },
  });
  expect(await callOperation(getPage, { caller: adminCaller(), params: page })).toMatchObject({
    status: 200,
    body: { slug: 'rules', draft: { title: 'Rules', body: 'Be kind. {{CONTACT_EMAIL}}' }, unresolved: ['{{CONTACT_EMAIL}}'] },
  });
  expect(await callOperation(getPage, { caller: adminCaller(), params: { slug: 'nope', language: 'en' } })).toMatchObject(
    refusal('target.not_found', 404),
  );
});

test('a caller who is not an admin now is refused before the operation runs', async () => {
  expect(await callOperation(getPage, { caller: memberCaller(), params: page })).toMatchObject(refusal('auth.admin_required', 403));
  expect(await callOperation(publishPage, { caller: memberCaller(), params: page })).toMatchObject(refusal('auth.admin_required', 403));
});

test('a save answers the page; publish and unpublish answer 204', async () => {
  const saved = await callOperation(savePage, { caller: adminCaller(), params: page, body: { title: 'Rules', body: 'Be kind.' } });
  expect(saved).toMatchObject({ status: 200, body: { slug: 'rules' } });
  expect(core.save).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), page, { title: 'Rules', bodyMd: 'Be kind.' });
  expect((await callOperation(publishPage, { caller: adminCaller(), params: page })).status).toBe(204);
  expect((await callOperation(unpublishPage, { caller: adminCaller(), params: page })).status).toBe(204);
  for (const body of [{ title: '', body: '' }, { title: 'x'.repeat(121), body: '' }, { title: 'Rules' }]) {
    expect(await callOperation(savePage, { caller: adminCaller(), params: page, body })).toMatchObject(refusal('form.invalid', 422));
  }
});
