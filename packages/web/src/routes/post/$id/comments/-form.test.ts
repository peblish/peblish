import type { CurrentSession } from '@peblish/core/identity/session';
import { beforeEach, expect, test, vi } from 'vitest';

// The comment forms' intents (-form.ts): each calls its core action with the comment the form
// names, and answers JSON once hydrated or 303 back to the page without scripts. The session, the
// budget and the core calls are stubbed.

const viewer = { userId: '019a0000-0000-7000-8000-0000000000a1', actorId: '019a0000-0000-7000-8000-0000000000a2' };
const postId = '019a0000-0000-7000-8000-0000000000d1';
const commentId = '019a0000-0000-7000-8000-0000000000d2';

const actions = vi.hoisted(() => ({
  createCommentAs: vi.fn(),
  updateCommentAs: vi.fn(),
  deleteCommentAs: vi.fn(),
  restoreCommentAs: vi.fn(),
}));
vi.mock('@peblish/core/comments/actions', () => actions);
vi.mock('@peblish/core/identity/throttle', () => ({ attempt: async () => ({ allowed: true }) }));
vi.mock('@peblish/core/config', () => ({ publicOrigin: () => 'https://disc.test' }));
const signedIn = vi.hoisted(() => ({ session: null as CurrentSession | null }));
vi.mock('../../../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../../../server/auth.ts')>();
  return { ...real, formSession: async (request: Request) => real.withSession(request, signedIn.session) };
});
const { handleCommentPost } = await import('./-form.ts');

beforeEach(() => {
  signedIn.session = {
    view: {
      ...viewer,
      name: 'mira',
      displayName: null,
      siteRole: 'user',
      emailVerified: true,
      twoFactorEnabled: false,
      ageDeclaredAt: null,
    },
    sessionId: '019a0000-0000-7000-8000-0000000000a3',
    email: 'mira@example.test',
    role: 'user',
    sessionCreatedAt: new Date(),
    setCookies: [],
  };
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue({ ok: true });
});

function post(address: Record<string, string>, body: Record<string, string>, json = false) {
  const headers = new Headers({ host: 'disc.test', origin: 'https://disc.test' });
  if (json) headers.set('accept', 'application/json');
  const url = `https://disc.test/post/${postId}/comments?${new URLSearchParams(address)}`;
  return handleCommentPost(new Request(url, { method: 'POST', headers, body: new URLSearchParams(body) }), postId);
}

test('edit, delete and restore each call their action with the comment the address names', async () => {
  actions.updateCommentAs.mockResolvedValue({ ok: true, changed: true, postId });
  const edit = await post({ comment: commentId }, { intent: 'edit', body: 'Changed' });
  expect([edit.status, edit.headers.get('location')]).toEqual([303, `/post/${postId}#comment-${commentId}`]);
  expect(actions.updateCommentAs).toHaveBeenCalledWith(expect.objectContaining({ actorId: viewer.actorId }), commentId, {
    bodyMd: 'Changed',
  });

  const remove = await post({ comment: commentId, focus: commentId }, { intent: 'delete' });
  expect([remove.status, remove.headers.get('location')]).toEqual([303, `/post/${postId}/comments/${commentId}#comment-${commentId}`]);
  expect(actions.deleteCommentAs).toHaveBeenCalledWith(expect.objectContaining({ actorId: viewer.actorId }), commentId);

  const restore = await post({ comment: commentId }, { intent: 'restore' }, true);
  expect([restore.status, await restore.json()]).toEqual([200, { ok: true, id: commentId }]);
  expect(actions.restoreCommentAs).toHaveBeenCalledWith(expect.objectContaining({ actorId: viewer.actorId }), commentId);
  expect(actions.deleteCommentAs).toHaveBeenCalledTimes(1);
});

test('a refused restore comes back as its reason: JSON once hydrated, ?commentError= without scripts', async () => {
  actions.restoreCommentAs.mockResolvedValue({ ok: false, reason: 'target.removed' });
  const json = await post({ comment: commentId }, { intent: 'restore' }, true);
  expect([json.status, await json.json()]).toEqual([400, { error: 'target.removed' }]);
  const plain = await post({ comment: commentId }, { intent: 'restore' });
  expect(plain.headers.get('location')).toBe(`/post/${postId}?commentError=target.removed#comments`);
});

test('a restore that names no comment, or not an id, reaches no action', async () => {
  const addresses: Record<string, string>[] = [{}, { comment: 'not-an-id' }];
  for (const address of addresses) {
    const answer = await post(address, { intent: 'restore' }, true);
    expect(await answer.json()).toEqual({ error: 'target.not_found' });
  }
  expect(actions.restoreCommentAs).not.toHaveBeenCalled();
});
