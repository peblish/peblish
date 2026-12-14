import type { CommunityListItem } from '@peblish/core/communities/read';

// The signed-out welcome on the home page (welcome.tsx): what it shows, worked out from the registration
// settings and the local communities. Plain functions, so they are tested alone.

/**
 * `open` (sign-up with an invite, the only way in) or `paused`. A full cap counts as paused: the
 * registration policy refuses every sign-up once the accounts reach it (registration.capped).
 */
export type SignUpState = 'open' | 'paused';

export function signUpState({ enabled, cap, accounts }: { enabled: boolean; cap: number; accounts: number }): SignUpState {
  return enabled && accounts < cap ? 'open' : 'paused';
}

/**
 * The community the paused line names as an example address, `!name@host`: the local community most people
 * follow among those anyone may post in, the first by name on a tie; null when there is none. `communities`
 * is the signed-out listing (listLocalCommunities: by name, the age-gated ones left out).
 */
export function exampleAddress(communities: readonly CommunityListItem[], host: string): string | null {
  const best = communities
    .filter((community) => !community.postingRestrictedToMods)
    .reduce<CommunityListItem | null>((pick, community) => (!pick || community.subscribers > pick.subscribers ? community : pick), null);
  return best ? `${best.actor.name}@${host}` : null;
}

/** The third reason: starting a community where members may, else reading along without an account. */
export type ThirdReason = 'create' | 'read';

export const thirdReason = (membersCanCreateCommunities: boolean): ThirdReason => (membersCanCreateCommunities ? 'create' : 'read');
