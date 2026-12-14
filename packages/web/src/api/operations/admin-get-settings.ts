import { SiteSettingsView } from '@peblish/schema/api/admin-settings';
import { defineOperation } from '../operation.ts';
import { settingsView } from './_admin-settings.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/settings',
  scope: 'admin:read',
  summary: 'Every site setting with its value and its default, and any whose stored value could not be read.',
  response: SiteSettingsView,
  handle: async ({ caller }) => settingsView(caller.principal),
});
