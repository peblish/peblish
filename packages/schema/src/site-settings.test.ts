import { expect, test } from 'vitest';
import { killSwitches, siteSettings, type SiteSettingKey } from './site-settings.ts';

test("every key's default passes its own schema", () => {
  for (const key of Object.keys(siteSettings) as SiteSettingKey[]) {
    expect(siteSettings[key].schema.allows(siteSettings[key].default), key).toBe(true);
  }
});

test('the brand is a checked-in pack or none, and the width one of three presets', () => {
  const brand = siteSettings['site.brand'].schema;
  expect(['', 'feddit'].map((value) => brand.allows(value))).toEqual([true, true]);
  expect(brand.allows('other')).toBe(false);
  const width = siteSettings['site.width'].schema;
  expect(['narrow', 'default', 'wide', 'full'].map((value) => width.allows(value))).toEqual([true, true, true, false]);
});

test('every kill switch is a boolean that defaults to a value its schema accepts', () => {
  for (const key of killSwitches) {
    expect(typeof siteSettings[key].default).toBe('boolean');
    expect(siteSettings[key].schema.allows(siteSettings[key].default)).toBe(true);
  }
});

test('the contact email is an address or empty', () => {
  const { schema } = siteSettings['contact.email'];
  expect(schema.allows('')).toBe(true);
  expect(schema.allows('abuse@feddit.test')).toBe(true);
  expect(schema.allows('not an address')).toBe(false);
});

test('the post limit takes whole numbers within its bounds: at least one post an hour, a wait of none to an hour', () => {
  const perHour = siteSettings['posting.per_hour'];
  expect(perHour.default).toBe(30);
  expect([0, 1, 1000, 1001, 2.5].map((value) => perHour.schema.allows(value))).toEqual([false, true, true, false, false]);
  const wait = siteSettings['posting.wait_minutes'];
  expect(wait.default).toBe(2);
  expect([-1, 0, 60, 61, 1.5].map((value) => wait.schema.allows(value))).toEqual([false, true, true, false, false]);
});
