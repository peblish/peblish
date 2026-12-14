import { readOwnAccount } from '@peblish/core/profiles/own';
import { Account } from '@peblish/schema/api/account';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { refMaker } from './_account.ts';
import { present } from './_read-site.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/account',
  scope: 'account:read',
  summary:
    'The calling account: its handle, display name, bio (Markdown), when it joined, and whether its email is verified and it declared 16+. Never the email address or anything about signing in.',
  response: Account,
  handle: async ({ caller }) => {
    const account = unwrap(await readOwnAccount(caller.principal));
    const { person } = await refMaker();
    const { id, handle, displayName } = person(account.actor);
    return present({
      id,
      handle,
      displayName,
      bio: account.bio ?? undefined,
      joinedAt: account.joinedAt,
      emailVerified: account.emailVerified,
      ageDeclared: account.ageDeclared,
    });
  },
});
