import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The vote writes with core's voteAs stubbed.

const core = vi.hoisted(() => ({ voteAs: vi.fn() }));
vi.mock('@peblish/core/votes/service', () => core);

const onPost = (await import('./set-post-vote.ts')).operation;
const onComment = (await import('./set-comment-vote.ts')).operation;

const caller = tokenCaller(['votes:write']);
const id = '019a0000-0000-7000-8000-0000000000e1';

beforeEach(() => {
  core.voteAs.mockReset().mockResolvedValue({ ok: true, value: 1, tally: { upvotes: 4, downvotes: 1 } });
});

test('each vote takes votes:write and is a PUT', () => {
  expect([onPost, onComment].map(({ scope, method }) => `${method} ${scope}`)).toEqual(['PUT votes:write', 'PUT votes:write']);
});

test('up, down and none are the values core casts; the answer is the vote held and the new counts', async () => {
  expect(await callOperation(onPost, { caller, params: { id }, body: { vote: 'up' } })).toMatchObject({
    status: 200,
    body: { myVote: 1, upvotes: 4, downvotes: 1 },
  });
  expect(core.voteAs).toHaveBeenLastCalledWith(caller.principal, { kind: 'post', id }, 1);
  core.voteAs.mockResolvedValueOnce({ ok: true, value: -1, tally: { upvotes: 3, downvotes: 2 } });
  await callOperation(onComment, { caller, params: { id }, body: { vote: 'down' } });
  expect(core.voteAs).toHaveBeenLastCalledWith(caller.principal, { kind: 'comment', id }, -1);
  // A vote taken back on content the age gate withholds: no counts, as core gives none.
  core.voteAs.mockResolvedValueOnce({ ok: true, value: 0, tally: null });
  const withdrawn = await callOperation(onPost, { caller, params: { id }, body: { vote: 'none' } });
  expect(withdrawn.body).toEqual({ myVote: 0 });
  expect(core.voteAs).toHaveBeenLastCalledWith(caller.principal, { kind: 'post', id }, 0);
});

test("core's refusal is the answer: a banned member, a removed post, content not found", async () => {
  for (const [reason, status] of [
    ['community.banned', 403],
    ['target.removed', 409],
    ['target.not_found', 404],
  ] as const) {
    core.voteAs.mockResolvedValueOnce({ ok: false, reason });
    expect((await callOperation(onPost, { caller, params: { id }, body: { vote: 'up' } })).status).toBe(status);
  }
});

test('bad input is a 422 before core: a number, another word, no vote, an id that is not one', async () => {
  for (const call of [
    { params: { id }, body: { vote: 1 } },
    { params: { id }, body: { vote: 'sideways' } },
    { params: { id }, body: {} },
    { params: { id: 'nope' }, body: { vote: 'up' } },
  ]) {
    expect((await callOperation(onComment, { caller, ...call })).status).toBe(422);
  }
  expect(core.voteAs).not.toHaveBeenCalled();
});
