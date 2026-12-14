import { updateSettingsAs } from '@peblish/core/settings/write';
import { SettingsPatchBody, SiteSettingsView } from '@peblish/schema/api/admin-settings';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { settingsView } from './_admin-settings.ts';

export const operation = defineOperation({
  method: 'PATCH',
  path: '/admin/settings',
  scope: 'admin:settings',
  summary: 'Change any site settings, the on/off switches included; each value is checked against its own shape.',
  body: SettingsPatchBody,
  response: SiteSettingsView,
  handle: async ({ caller, body }) => {
    const banner = body['site.banner'];
    if (banner) {
      // Only an admin learns whether a banner is acceptable, as updateSettingsAs decides for the rest: an empty change asks the policy alone.
      unwrap(await updateSettingsAs(caller.principal, {}));
      // The form's own rule: a banner that is on has a message to show.
      if (banner.enabled && !banner.message.trim())
        refuse('form.invalid', { errors: [{ path: 'body.site.banner.message', message: 'must not be empty when enabled' }] });
    }
    unwrap(await updateSettingsAs(caller.principal, body));
    return settingsView(caller.principal);
  },
});
