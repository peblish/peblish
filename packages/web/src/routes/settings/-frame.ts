import { hasTokens } from '@peblish/core/identity/api-tokens';
import { readSetting } from '@peblish/core/settings/read';
import { createServerFn } from '@tanstack/react-start';
import { pageSession } from '../../server/auth.ts';

/**
 * What every settings tab's layout needs beyond its own page: whether the API tokens tab shows. It does while
 * the site's API is on, and whenever the account has tokens, so they can always be found and revoked.
 */
export const loadSettingsFrame = createServerFn({ method: 'GET' }).handler(async () => {
  if (await readSetting('api.enabled')) return { tokensTab: true };
  const session = await pageSession();
  return { tokensTab: session !== null && (await hasTokens(session.view.userId)) };
});
