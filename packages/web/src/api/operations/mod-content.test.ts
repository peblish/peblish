import { ModInput } from '@peblish/schema/modlog';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

const core = vi.hoisted(() => ({
  removeAs: vi.fn(),
  restoreAs: vi.fn(),
  lockAs: vi.fn(),
  unlockAs: vi.fn(),
  pinAs: vi.fn(),
  unpinAs: vi.fn(),
}));
vi.mock('@peblish/core/bans/service', () => core);

const operations = {
  removePost: (await import('./mod-remove-post.ts')).operation,
  restorePost: (await import('./mod-restore-post.ts')).operation,
  removeComment: (await import('./mod-remove-comment.ts')).operation,
  restoreComment: (await import('./mod-restore-comment.ts')).operation,
  lock: (await import('./mod-lock-post.ts')).operation,
  unlock: (await import('./mod-unlock-post.ts')).operation,
  feature: (await import('./mod-feature-post.ts')).operation,
  unfeature: (await import('./mod-unfeature-post.ts')).operation,
};

const id = '019a0000-0000-7000-8000-0000000000f1';
const modlogId = '019a0000-0000-7000-8000-0000000000f2';
const moderator = tokenCaller(['mod:write']);

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset().mockResolvedValue({ ok: true, modlogId });
});

test('each action takes mod:write and answers its modlog entry, passing core an input it accepts', async () => {
  const cases = [
    [operations.removePost, core.removeAs, { kind: 'post', id }],
    [operations.restorePost, core.restoreAs, { kind: 'post', id }],
    [operations.removeComment, core.removeAs, { kind: 'comment', id }],
    [operations.restoreComment, core.restoreAs, { kind: 'comment', id }],
    [operations.lock, core.lockAs, id],
    [operations.unlock, core.unlockAs, id],
    [operations.feature, core.pinAs, id],
    [operations.unfeature, core.unpinAs, id],
  ] as const;
  for (const [operation, fn, target] of cases) {
    expect(operation.scope).toBe('mod:write');
    const answer = await callOperation(operation, { caller: moderator, params: { id }, body: { reason: ' Spam ', public: false } });
    expect(answer).toMatchObject({ status: 200, body: { modlogId } });
    expect(fn).toHaveBeenLastCalledWith(moderator.principal, target, { reason: 'Spam', public: false });
    expect(ModInput.allows(fn.mock.lastCall?.[2])).toBe(true);
  }
});

test("core's refusal is the answer: a non-moderator, a blank reason, a post already locked", async () => {
  core.removeAs.mockResolvedValueOnce({ ok: false, reason: 'mod.moderator_required' });
  const refused = await callOperation(operations.removePost, { caller: moderator, params: { id }, body: { reason: 'Spam' } });
  expect([refused.status, (refused.body as { code: string }).code]).toEqual([403, 'mod.moderator_required']);
  core.removeAs.mockResolvedValueOnce({ ok: false, reason: 'reason.required' });
  expect((await callOperation(operations.removePost, { caller: moderator, params: { id }, body: { reason: '  ' } })).status).toBe(422);
  expect(core.removeAs).toHaveBeenLastCalledWith(moderator.principal, { kind: 'post', id }, { reason: null });
  core.lockAs.mockResolvedValueOnce({ ok: false, reason: 'target.locked' });
  expect((await callOperation(operations.lock, { caller: moderator, params: { id }, body: {} })).status).toBe(409);
});

test('bad input is a 422 before core: no reason for a removal, an id that is not one, an unknown key', async () => {
  for (const call of [
    { params: { id }, body: {} },
    { params: { id: 'nope' }, body: { reason: 'Spam' } },
    { params: { id }, body: { reason: 'Spam', notify: true } },
    { params: { id }, body: { reason: 'x'.repeat(10_001) } },
  ]) {
    expect((await callOperation(operations.removePost, { caller: moderator, ...call })).status).toBe(422);
  }
  expect(core.removeAs).not.toHaveBeenCalled();
});
