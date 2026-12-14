import { siteBanCandidate } from '@peblish/core/bans/read';
import { localHandles } from '@peblish/core/identity/handles';
import { BanCandidate, BanCandidateQuery } from '@peblish/schema/api/admin-bans';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { personRef } from './_admin-refs.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/bans/candidate',
  scope: 'admin:read',
  summary: 'The person or bot a handle names, with the posts and comments a ban that removes their content would remove.',
  query: BanCandidateQuery,
  response: BanCandidate,
  handle: async ({ caller, query }) => {
    const [found, { host }] = await Promise.all([siteBanCandidate(caller.principal, query.handle), localHandles()]);
    const { candidate } = unwrap(found);
    if (!candidate) refuse('target.not_found');
    return { person: personRef(candidate.person, host), counts: candidate.counts, banned: candidate.banned };
  },
});
