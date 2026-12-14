import { type } from 'arktype';

/** GET /api/v1/site: what any caller may know about the instance. */
export const SiteSummary = type({
  name: 'string',
  description: 'string',
  host: 'string',
  software: { name: 'string', version: 'string' },
  /** Sign-up is switched on; it also needs an invite in the beta. */
  registration: { enabled: 'boolean', inviteRequired: 'boolean' },
});
