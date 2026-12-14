import { type } from 'arktype';
import { Handle, Id, Scopes, SiteRole, Timestamp } from './wire.ts';

/** GET /api/v1/token: the calling token and the account it acts for. */
export const TokenSummary = type({
  name: 'string',
  scopes: Scopes,
  expiresAt: Timestamp,
  owner: { id: Id, handle: Handle, siteRole: SiteRole },
});
