import { defaultBanner } from '@peblish/schema/banner';
import { siteSettings } from '@peblish/schema/site-settings';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation } from '../testing.ts';
import { adminCaller, expectScopes, memberCaller, refusal, refusedUnlessAdmin } from './_admin-testing.ts';
import { operation as getSettings } from './admin-get-settings.ts';
import { operation as updateSettings } from './admin-update-settings.ts';

const core = vi.hoisted(() => ({ overview: vi.fn(), update: vi.fn() }));
vi.mock('@peblish/core/settings/overview', () => ({ settingsOverview: core.overview }));
vi.mock('@peblish/core/settings/write', () => ({ updateSettingsAs: core.update }));

const values = Object.fromEntries(Object.entries(siteSettings).map(([key, setting]) => [key, setting.default]));

beforeEach(() => {
  vi.resetAllMocks();
  core.overview.mockImplementation(
    refusedUnlessAdmin({ values: { ...values, 'api.enabled': true }, unreadable: ['site.banner'], accounts: 3, host: 'feddit.test' }),
  );
  core.update.mockImplementation(refusedUnlessAdmin({ changed: [], modlogId: null }));
});

test('reading needs admin:read and changing admin:settings', async () => {
  await expectScopes([getSettings], [updateSettings], 'admin:settings');
});

test('every setting with its value and its default', async () => {
  const answer = await callOperation(getSettings, { caller: adminCaller() });
  expect(answer).toMatchObject({
    status: 200,
    body: { values: { 'api.enabled': true }, defaults: { 'api.enabled': false, 'registration.cap': 25 }, unreadable: ['site.banner'] },
  });
});

test('a caller who is not an admin now is refused before the operation runs', async () => {
  expect(await callOperation(getSettings, { caller: memberCaller() })).toMatchObject(refusal('auth.admin_required', 403));
  const body = { 'posting.enabled': false };
  expect(await callOperation(updateSettings, { caller: memberCaller(), body })).toMatchObject(refusal('auth.admin_required', 403));
});

test('a change passes to core as it came, switches included, and answers the settings', async () => {
  const body = { 'posting.enabled': false, 'site.name': 'Feddit', 'registration.cap': 40 };
  expect(await callOperation(updateSettings, { caller: adminCaller(), body })).toMatchObject({ status: 200 });
  expect(core.update).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), body);
});

test("each value is checked against its own setting's shape, and unknown keys are refused", async () => {
  for (const body of [
    { 'posting.enabled': 'off' },
    { 'registration.cap': -1 },
    { 'site.name': 'x'.repeat(41) },
    { 'site.colour': 'red' },
  ]) {
    expect(await callOperation(updateSettings, { caller: adminCaller(), body })).toMatchObject(refusal('form.invalid', 422));
  }
  expect(core.update).not.toHaveBeenCalled();
});

test('a banner that is on needs a message, as the form requires, and only an admin learns it', async () => {
  const banner = { ...defaultBanner, enabled: true, message: ' ' };
  const answer = await callOperation(updateSettings, { caller: adminCaller(), body: { 'site.banner': banner } });
  expect(answer).toMatchObject(refusal('form.invalid', 422));
  expect(answer.body).toMatchObject({ errors: [{ path: 'body.site.banner.message' }] });
  expect(core.update).toHaveBeenCalledTimes(1);
  expect(core.update).toHaveBeenCalledWith(expect.anything(), {});
  expect(await callOperation(updateSettings, { caller: memberCaller(), body: { 'site.banner': banner } })).toMatchObject(
    refusal('auth.admin_required', 403),
  );
});
