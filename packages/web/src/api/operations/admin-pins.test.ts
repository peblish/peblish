import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

const core = vi.hoisted(() => ({ sitePinAs: vi.fn(), siteUnpinAs: vi.fn() }));
vi.mock('@peblish/core/bans/service', () => core);

const pin = (await import('./admin-pin-post.ts')).operation;
const unpin = (await import('./admin-unpin-post.ts')).operation;

const id = '019a0000-0000-7000-8000-0000000000f1';
const modlogId = '019a0000-0000-7000-8000-0000000000f2';
const admin = tokenCaller(['admin:pins'], 'admin');

beforeEach(() => {
  for (const fn of Object.values(core)) fn.mockReset().mockResolvedValue({ ok: true, modlogId });
});

test('a site pin and its removal take admin:pins and answer the modlog entry', async () => {
  for (const [operation, fn] of [
    [pin, core.sitePinAs],
    [unpin, core.siteUnpinAs],
  ] as const) {
    expect(operation.scope).toBe('admin:pins');
    const answer = await callOperation(operation, { caller: admin, params: { id }, body: {} });
    expect(answer).toMatchObject({ status: 200, body: { modlogId } });
    expect(fn).toHaveBeenLastCalledWith(admin.principal, id, { reason: null });
  }
});

test("core's refusal is the answer: a post already pinned, or a removed one", async () => {
  core.sitePinAs.mockResolvedValueOnce({ ok: false, reason: 'target.removed' });
  expect((await callOperation(pin, { caller: admin, params: { id }, body: {} })).status).toBe(409);
  core.sitePinAs.mockResolvedValueOnce({ ok: false, reason: 'target.pinned' });
  expect((await callOperation(pin, { caller: admin, params: { id }, body: {} })).status).toBe(409);
});

test('a token of someone who is not a site admin never reaches core', async () => {
  const answer = await callOperation(pin, { caller: tokenCaller(['admin:pins']), params: { id }, body: {} });
  expect(answer.status).toBe(403);
  expect(core.sitePinAs).not.toHaveBeenCalled();
});
