import { expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// GET /modlog with core's modlog reads stubbed.

const core = vi.hoisted(() => ({ readModlogPage: vi.fn(), describeTargets: vi.fn() }));
vi.mock('@peblish/core/modlog/page', () => ({ readModlogPage: core.readModlogPage }));
vi.mock('@peblish/core/modlog/describe', () => ({ describeTargets: core.describeTargets }));
vi.mock('@peblish/core/identity/handles', async () => (await import('./_read-testing.ts')).handles);
vi.mock('../../server/markdown.ts', async () => (await import('./_read-testing.ts')).markdown);

const { operation } = await import('./list-modlog.ts');
const { mira, postId, tea } = await import('./_read-testing.ts');
const caller = tokenCaller(['read']);
const entryId = '019a0000-0000-7000-8000-000000000101';

test('needs the read scope', () => {
  expect(operation.scope).toBe('read');
});

test("a member's view, filtered; a ban keeps only the details the page prints", async () => {
  core.readModlogPage.mockResolvedValue({ entries: [], next: null, total: 1, from: 1 });
  core.describeTargets.mockResolvedValue([
    {
      entry: {
        id: entryId,
        action: 'mod.ban',
        createdAt: '2026-12-02T09:00:00.000Z',
        public: true,
        reason: 'Spam',
        reasonWithheld: false,
        actorApId: mira.apId,
        details: {
          expiresAt: '2027-01-01T00:00:00+00:00',
          removeContent: true,
          removedPosts: 2,
          changes: { secret: { before: 1, after: 2 } },
        },
      },
      relayed: false,
      staff: false,
      moderator: { id: mira.id, handle: 'mira', local: true, host: 'feddit.test' },
      community: { id: tea.id, handle: 'tea', local: true, host: 'feddit.test' },
      target: { kind: 'post', postId, apId: `https://feddit.test/post/${postId}`, label: 'Green tea', author: null },
    },
  ]);
  const { status, body } = await callOperation(operation, { caller, query: { community: tea.id, action: 'bans', remote: 'true' } });
  expect(status).toBe(200);
  expect((body as { items: object[] }).items[0]).toEqual({
    id: entryId,
    action: 'mod.ban',
    createdAt: '2026-12-02T09:00:00.000Z',
    public: true,
    reason: 'Spam',
    reasonWithheld: false,
    relayed: false,
    moderator: { id: mira.id, handle: 'mira@feddit.test', local: true },
    community: { id: tea.id, handle: 'tea@feddit.test', local: true },
    target: { kind: 'post', id: postId, apId: `https://feddit.test/post/${postId}`, text: 'Green tea' },
    expiresAt: '2027-01-01T00:00:00.000Z',
    removeContent: true,
    removedPosts: 2,
  });
  const viewer = { admin: false, moderates: [], actorId: mira.id };
  expect(core.readModlogPage).toHaveBeenCalledWith(
    { limit: 25, communityId: tea.id, actions: ['mod.ban', 'mod.unban', 'mod.site_ban', 'mod.site_unban'], remote: true },
    { viewer },
  );
});

test("a custom code change is a public row; its text before and after is not in the API's", async () => {
  core.readModlogPage.mockResolvedValue({ entries: [], next: null, total: 1, from: 1 });
  core.describeTargets.mockResolvedValue([
    {
      entry: {
        id: entryId,
        action: 'settings.update',
        createdAt: '2026-12-12T09:00:00.000Z',
        public: true,
        reason: null,
        reasonWithheld: false,
        actorApId: mira.apId,
        details: { changes: { 'custom.css': { before: '.pb-old {}', after: '.pb-new {}' } } },
      },
      relayed: false,
      staff: false,
      moderator: { id: mira.id, handle: 'mira', local: true, host: 'feddit.test' },
      community: null,
      target: null,
    },
  ]);
  const { body } = await callOperation(operation, { caller, query: {} });
  const [item] = (body as { items: object[] }).items;
  expect(item).toEqual({
    id: entryId,
    action: 'settings.update',
    createdAt: '2026-12-12T09:00:00.000Z',
    public: true,
    reasonWithheld: false,
    relayed: false,
    moderator: { id: mira.id, handle: 'mira@feddit.test', local: true },
  });
  expect(JSON.stringify(body)).not.toContain('pb-');
});

test('an action group the page does not have is refused', async () => {
  const { status } = await callOperation(operation, { caller, query: { action: 'settings' } });
  expect(status).toBe(422);
});
