import { CommunityInput } from '@peblish/core/communities/input';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';

// The community edit, with core's update stubbed (core decides who may edit and judges the fields).

const core = vi.hoisted(() => ({ updateCommunityAs: vi.fn() }));
vi.mock('@peblish/core/communities/update', () => ({ updateCommunityAs: core.updateCommunityAs }));

const { operation: edit } = await import('./update-community.ts');
const caller = tokenCaller(['communities:write']);
const id = '019a0000-0000-7000-8000-0000000000d1';

beforeEach(() => {
  core.updateCommunityAs.mockReset();
  core.updateCommunityAs.mockResolvedValue({ ok: true });
});

test("takes communities:write; the patch core gets is the form's, blank text as none", async () => {
  expect(edit.scope).toBe('communities:write');
  const body = {
    displayName: '  ',
    description: 'All about tea.',
    postingRestricted: true,
    nsfl: false,
    languages: ['en', 'und'],
    rules: [{ title: 'Be kind', body: '' }, { title: 'No spam' }],
  };
  expect((await callOperation(edit, { caller, params: { id }, body })).status).toBe(204);
  const patch = core.updateCommunityAs.mock.lastCall?.[2];
  expect(patch).toEqual({
    displayName: null,
    description: 'All about tea.',
    postingRestrictedToMods: true,
    nsfl: false,
    languages: ['en', 'und'],
    rules: [
      { title: 'Be kind', body: null },
      { title: 'No spam', body: null },
    ],
  });
  expect(CommunityInput.allows(patch)).toBe(true);
  expect(core.updateCommunityAs).toHaveBeenCalledWith(caller.principal, id, patch);
});

test('someone who does not moderate it is refused by core; a field core will not take is a 422', async () => {
  core.updateCommunityAs.mockResolvedValueOnce({ ok: false, reason: 'mod.moderator_required' });
  expect(await callOperation(edit, { caller, params: { id }, body: { sensitive: true } })).toMatchObject({
    status: 403,
    body: { code: 'mod.moderator_required' },
  });
  core.updateCommunityAs.mockResolvedValueOnce({ ok: false, reason: 'community.invalid' });
  expect((await callOperation(edit, { caller, params: { id }, body: { rules: [{ title: '   ' }] } })).status).toBe(422);
});

test('an edit of nothing, an unknown field, an upload or a list too long is a 422 before core', async () => {
  for (const body of [
    {},
    { name: 'coffee' },
    { icon: 'https://images.example/i.png' },
    { postingWarning: 'Careful' },
    { languages: ['English'] },
    { rules: Array.from({ length: 16 }, () => ({ title: 'Rule' })) },
    { displayName: 'x'.repeat(101) },
  ]) {
    expect((await callOperation(edit, { caller, params: { id }, body })).status, JSON.stringify(body).slice(0, 40)).toBe(422);
  }
  expect(core.updateCommunityAs).not.toHaveBeenCalled();
});
