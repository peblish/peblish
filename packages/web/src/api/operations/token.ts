import { localHandles } from '@peblish/core/identity/handles';
import { TokenSummary } from '@peblish/schema/api/token';
import { defineOperation } from '../operation.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/token',
  scope: 'any',
  summary: 'The calling token: its name, scopes and expiry, and the account it acts for.',
  response: TokenSummary,
  handle: async ({ caller }) => {
    const { handle } = await localHandles();
    return {
      name: caller.token.name,
      scopes: caller.token.scopes,
      expiresAt: caller.token.expiresAt.toISOString(),
      owner: { id: caller.principal.actorId, handle: handle(caller.name).handle, siteRole: caller.grantedRole },
    };
  },
});
