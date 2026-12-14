import { expect, test } from 'vitest';
import { hostFrom, readBody } from './-act.ts';

test('a host is read from a bare host or a pasted address, in lower case', () => {
  expect(hostFrom('Lemmy.World')).toBe('lemmy.world');
  expect(hostFrom('  https://Lemmy.World/c/news ')).toBe('lemmy.world');
  expect(hostFrom('lemmy.world:8443')).toBe('lemmy.world:8443');
  expect(hostFrom('not a host')).toBe('not a host');
});

test("a reason with a NUL, which the database cannot store, is an invalid form and the peer's row is never written", () => {
  const block = { intent: 'block', domain: 'lemmy.test' };
  expect(readBody({ ...block, reason: 'Spam wave' })).toEqual({ ...block, reason: 'Spam wave' });
  expect(readBody(block)).toEqual(block);
  expect(readBody({ ...block, reason: 'Spam\u0000wave' })).toBe('form.invalid');
  // A body that names no peer, or no button, is still not found, whatever its reason.
  expect(readBody({ intent: 'block', reason: 'Spam\u0000wave' })).toBe('target.not_found');
  expect(readBody({ intent: 'shout', domain: 'lemmy.test' })).toBe('target.not_found');
});
