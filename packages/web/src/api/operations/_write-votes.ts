import { voteAs } from '@peblish/core/votes/service';
import type { VoteAnswer, VoteInput } from '@peblish/schema/api/votes';
import type { ContentRef } from '@peblish/schema/ids';
import type { ApiCaller } from '../operation.ts';
import { unwrap } from '../problem.ts';

const values = { up: 1, down: -1, none: 0 } as const;

/** Sets or takes back the caller's vote; core decides whether they may vote there. */
export async function setVote(caller: ApiCaller, target: ContentRef, { vote }: VoteInput): Promise<VoteAnswer> {
  const { value, tally } = unwrap(await voteAs(caller.principal, target, values[vote]));
  return { myVote: value, ...(tally && { upvotes: tally.upvotes, downvotes: tally.downvotes }) };
}
