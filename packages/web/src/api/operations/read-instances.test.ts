import { expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// GET /instances with core's public list stubbed.

const core = vi.hoisted(() => ({ publicInstances: vi.fn() }));
vi.mock('@peblish/core/peers/public', () => ({ publicInstances: core.publicInstances }));

const { operation } = await import('./list-instances.ts');
const caller = tokenCaller(['read']);

test('needs the read scope', () => {
  expect(operation.scope).toBe('read');
});

test('pages the list by host', async () => {
  core.publicInstances.mockResolvedValue([
    { domain: 'a.example', software: 'lemmy' },
    { domain: 'b.example', software: null },
    { domain: 'c.example', software: 'piefed' },
  ]);
  const first = await callOperation(operation, { caller, query: { limit: '2' } });
  const { items, nextCursor } = first.body as { items: object[]; nextCursor: string };
  expect(items).toEqual([{ host: 'a.example', software: 'lemmy' }, { host: 'b.example' }]);
  const second = await callOperation(operation, { caller, query: { cursor: nextCursor } });
  expect(second.body).toEqual({ items: [{ host: 'c.example', software: 'piefed' }], nextCursor: null });
});

test('a limit above 50 is refused', async () => {
  const { status, body } = await callOperation(operation, { caller, query: { limit: '51' } });
  expect([status, (body as { errors: { path: string }[] }).errors[0]?.path]).toEqual([422, 'query.limit']);
});
