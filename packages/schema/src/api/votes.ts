import { type } from 'arktype';

// The caller's vote on a post or a comment: set up or down, or take it back with none.

export const VoteInput = type({ '+': 'reject', vote: "'up' | 'down' | 'none'" });
export type VoteInput = typeof VoteInput.infer;

/**
 * The vote now held (as the read shapes' myVote) and the target's new counts. The counts are left
 * out where the sensitive-content gate withholds the target from the caller, who may still take
 * back a vote cast before.
 */
export const VoteAnswer = type({
  myVote: '-1 | 0 | 1',
  'upvotes?': 'number.integer >= 0',
  'downvotes?': 'number.integer >= 0',
});
export type VoteAnswer = typeof VoteAnswer.infer;
