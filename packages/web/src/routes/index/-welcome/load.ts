import { membersCanCreateCommunities } from '@peblish/core/communities/member-create';
import { listLocalCommunities } from '@peblish/core/communities/read';
import { localHandles } from '@peblish/core/identity/handles';
import { registrationOverview } from '@peblish/core/registration/settings';
import { createServerFn } from '@tanstack/react-start';
import { exampleAddress, signUpState, thirdReason } from './state.ts';

/**
 * The welcome's data for a signed-out visitor on the home page (the route asks only when the root loader found
 * no session): whether sign-up is open and, while it is paused, a real local community's address for the
 * fediverse line, and whether members may start communities (the `communities.member_create` setting), which picks the
 * third reason. Signed-out `/` is the busiest page, so the communities are read only when that line needs one.
 */
export const loadWelcome = createServerFn({ method: 'GET' }).handler(async () => {
  const [overview, membersCreate] = await Promise.all([registrationOverview(), membersCanCreateCommunities()]);
  const signUp = signUpState(overview);
  const example =
    signUp === 'paused'
      ? await Promise.all([listLocalCommunities(), localHandles()]).then(([communities, { host }]) => exampleAddress(communities, host))
      : null;
  return { signUp, example, third: thirdReason(membersCreate) };
});

export type WelcomeData = Awaited<ReturnType<typeof loadWelcome>>;
