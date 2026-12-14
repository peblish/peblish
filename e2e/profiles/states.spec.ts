import { expect, test } from '@playwright/test';
import { skipWithoutKit } from '../support/kit.ts';
import { galleryStates, stateProblems } from '../support/states.ts';

// The people area's compositions (a profile's header and tabs, the You page's links) through
// the shared state helper, in light and dark, under forced colours and reduced motion and at a phone's width:
// every control is a 44px phone target.
test.beforeEach(async ({ request }) => skipWithoutKit(request));
test.setTimeout(240_000);

const compositions: Record<string, string[]> = {
  'profile-header': ['rest', 'hover', 'focus', 'pressed'],
  'profile-tabs': ['rest', 'selected', 'hover', 'focus', 'pressed'],
  'you-links': ['rest', 'hover', 'focus', 'pressed'],
};

for (const [composition, states] of Object.entries(compositions)) {
  test(`/kit/${composition}: every state, scheme and condition passes`, async ({ browser, baseURL }) => {
    const checks = await galleryStates(browser, baseURL!, `/kit/${composition}`);
    expect([...new Set(checks.map(({ state }) => state))]).toEqual(states);
    expect(checks).toHaveLength(states.length * 2 * 4);
    expect(stateProblems(checks, { target: 44 })).toEqual([]);
  });
}
