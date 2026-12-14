import { findLocalPerson } from '@peblish/core/identity/handles';
import { createInviteAs, readInvite } from '@peblish/core/registration/invites';
import { CreatedInvite, InviteCreateBody } from '@peblish/schema/api/admin-registration';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { invite } from './_admin-invites.ts';
import { storableAt } from './_write-input.ts';

const DAY = 86_400_000;

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/invites',
  scope: 'admin:registration',
  summary: 'Create an invite; its code is in this answer and never shown again.',
  body: InviteCreateBody,
  status: 201,
  response: CreatedInvite,
  handle: async ({ caller, body }) => {
    // The referrer defaults to the caller, as on the form; the chain then starts at them.
    const referrer = await findLocalPerson(body.referrer?.trim() || caller.name);
    if (!referrer) refuse('target.not_found');
    const created = unwrap(
      await createInviteAs(caller.principal, {
        referrerId: referrer.id,
        label: storableAt('body.label', body.label?.trim() || null),
        maxUses: body.maxUses,
        expiresAt: body.expiresInDays === undefined ? null : new Date(Date.now() + body.expiresInDays * DAY),
      }),
    );
    const { invite: row } = unwrap(await readInvite(caller.principal, created.id));
    if (!row) return refuse('target.not_found');
    return { invite: invite(row), code: created.code };
  },
});
