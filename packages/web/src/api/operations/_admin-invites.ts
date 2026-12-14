import type { Invite } from '@peblish/schema/api/admin-registration';
import type { InviteRow } from '@peblish/schema/invite';
import { refuse } from '../problem.ts';

export function invite(row: InviteRow): typeof Invite.infer {
  // A listed invite has a stored code, so its status is never 'unknown' (that is a lookup's answer for a code nobody holds).
  if (row.status === 'unknown') refuse('api.internal');
  return {
    id: row.id,
    label: row.label,
    referrer: row.referrer?.handle ?? null,
    uses: row.uses,
    maxUses: row.maxUses,
    expiresAt: row.expiresAt,
    status: row.status,
    createdAt: row.createdAt,
    usedBy: row.usedBy.map((use) => ({ handle: use.handle, usedAt: use.usedAt, emailVerified: use.emailVerified, deleted: use.deleted })),
  };
}
