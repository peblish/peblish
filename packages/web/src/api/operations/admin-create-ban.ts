import { readSiteBan } from '@peblish/core/bans/read';
import { siteBanAs } from '@peblish/core/bans/service';
import { localHandles } from '@peblish/core/identity/handles';
import { SiteBan, SiteBanBody } from '@peblish/schema/api/admin-bans';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { siteBan } from './_admin-bans.ts';
import { banEnd, modInput } from './_mod.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/bans',
  scope: 'admin:bans',
  summary:
    'Ban a person or bot from the site, with a reason, an optional expiry (at least a minute ahead) and optionally removing their content.',
  body: SiteBanBody,
  status: 201,
  response: SiteBan,
  handle: async ({ caller, body }) => {
    unwrap(
      await siteBanAs(caller.principal, body.person, {
        ...modInput({ reason: body.reason, public: body.public ?? false }),
        expiresAt: banEnd(body.expiresAt),
        removeContent: body.removeContent ?? false,
      }),
    );
    const [read, { host }] = await Promise.all([readSiteBan(caller.principal, body.person), localHandles()]);
    const { ban } = unwrap(read);
    if (!ban) return refuse('target.not_found');
    return siteBan(ban, host);
  },
});
