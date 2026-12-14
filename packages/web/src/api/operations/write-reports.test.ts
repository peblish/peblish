import { reportCategories } from '@peblish/core/reports/categories';
import { reportCategoryKeys } from '@peblish/schema/api/reports';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// Filing a report with core's createReportAs and the throttle stubbed.

const core = vi.hoisted(() => ({ attempt: vi.fn(), createReportAs: vi.fn() }));
vi.mock('@peblish/core/identity/throttle', () => ({ attempt: core.attempt, budgets: { report: { id: { seconds: 3600 } } } }));
vi.mock('@peblish/core/reports/actions', () => ({ createReportAs: core.createReportAs }));

const { operation } = await import('./create-report.ts');

const caller = tokenCaller(['reports:write']);
const id = '019a0000-0000-7000-8000-0000000000e1';

beforeEach(() => {
  core.attempt.mockReset().mockResolvedValue({ allowed: true });
  core.createReportAs.mockReset().mockResolvedValue({ ok: true, id, number: 7, apId: null });
});

test("the API offers exactly core's report categories", () => {
  expect([...reportCategoryKeys]).toEqual([...reportCategories]);
});

test('a report takes reports:write, spends the report budget, and answers 201 with its case number only', async () => {
  expect(operation.scope).toBe('reports:write');
  const answer = await callOperation(operation, {
    caller,
    body: { target: { kind: 'post', id }, category: 'other', details: ' Off topic\r\nagain ' },
  });
  expect(answer).toMatchObject({ status: 201, body: { number: 7 } });
  expect(answer.body).toEqual({ number: 7 });
  expect(core.attempt).toHaveBeenCalledWith('report', { id: caller.principal.actorId });
  expect(core.createReportAs).toHaveBeenCalledWith(caller.principal, {
    target: { kind: 'post', id },
    category: 'other',
    forward: false,
    details: ' Off topic\nagain ',
  });
  await callOperation(operation, { caller, body: { target: { kind: 'actor', id }, category: 'spam', forward: true } });
  expect(core.createReportAs).toHaveBeenLastCalledWith(caller.principal, {
    target: { kind: 'actor', id },
    category: 'spam',
    forward: true,
    details: '',
  });
});

test("core's refusal is the answer: a banned member, a second open report, other without details, the budget spent", async () => {
  for (const [reason, status] of [
    ['community.banned', 403],
    ['report.duplicate', 409],
    ['report.reason_required', 422],
    ['report.forward_unavailable', 422],
  ] as const) {
    core.createReportAs.mockResolvedValueOnce({ ok: false, reason });
    const answer = await callOperation(operation, { caller, body: { target: { kind: 'comment', id }, category: 'other' } });
    expect([answer.status, (answer.body as { code: string }).code]).toEqual([status, reason]);
  }
  core.attempt.mockResolvedValueOnce({ allowed: false });
  const limited = await callOperation(operation, { caller, body: { target: { kind: 'post', id }, category: 'spam' } });
  expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '3600']);
  expect(core.createReportAs).toHaveBeenCalledTimes(4);
});

test('bad input is a 422 before the budget and core: an unknown category or kind, details over 2000 or with a NUL, forwarding hosts', async () => {
  for (const body of [
    { target: { kind: 'post', id }, category: 'rude' },
    { target: { kind: 'person', id }, category: 'spam' },
    { target: { kind: 'post', id: 'nope' }, category: 'spam' },
    { target: { kind: 'post', id }, category: 'other', details: 'x'.repeat(2001) },
    { target: { kind: 'post', id }, category: 'spam', hosts: ['lemmy.example'] },
  ]) {
    expect((await callOperation(operation, { caller, body })).status).toBe(422);
  }
  const nul = await callOperation(operation, { caller, body: { target: { kind: 'post', id }, category: 'spam', details: 'a\u0000b' } });
  expect(nul).toMatchObject({ status: 422, body: { errors: [{ path: 'body.details' }] } });
  expect(core.attempt).not.toHaveBeenCalled();
  expect(core.createReportAs).not.toHaveBeenCalled();
});
