import type { CommunityListItem } from '@peblish/core/communities/read';
import { describe, expect, test } from 'vitest';
import { exampleAddress, signUpState, thirdReason } from './state.ts';

const community = (name: string, subscribers: number, postingRestrictedToMods = false) =>
  ({ actor: { name }, subscribers, postingRestrictedToMods }) as CommunityListItem;

describe('signUpState', () => {
  test('open while the switch is on and the accounts are under the cap', () => {
    expect(signUpState({ enabled: true, cap: 25, accounts: 24 })).toBe('open');
  });
  test('paused when the switch is off', () => {
    expect(signUpState({ enabled: false, cap: 25, accounts: 0 })).toBe('paused');
  });
  test('paused once the cap is reached, as the registration policy refuses every sign-up then', () => {
    expect(signUpState({ enabled: true, cap: 25, accounts: 25 })).toBe('paused');
    expect(signUpState({ enabled: true, cap: 25, accounts: 30 })).toBe('paused');
  });
});

describe('exampleAddress', () => {
  test('the most followed community anyone may post in, on this host', () => {
    expect(exampleAddress([community('art', 3), community('bread', 9), community('news', 40, true)], 'feddit.com')).toBe(
      'bread@feddit.com',
    );
  });
  test('the first in the listing (by name) on a tie', () => {
    expect(exampleAddress([community('art', 3), community('bread', 3)], 'feddit.com')).toBe('art@feddit.com');
  });
  test('none without an open local community', () => {
    expect(exampleAddress([], 'feddit.com')).toBeNull();
    expect(exampleAddress([community('news', 4, true)], 'feddit.com')).toBeNull();
  });
});

test('the third reason: start a community where members may, else read along', () => {
  expect(thirdReason(true)).toBe('create');
  expect(thirdReason(false)).toBe('read');
});
