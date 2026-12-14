import { createFileRoute, notFound } from '@tanstack/react-router';
import { userPath } from '../../../shell/paths.ts';
import { atomLink } from '../../-atom/link.ts';
import { profileTitle, titleContext } from './-head.ts';
import { loadProfile } from './-load.ts';
import { parseProfileSearch, resolveProfileSearch } from './-search.ts';
import { ProfilePage } from './-ui/profile-page.tsx';
import profileCss from './-ui/profile.css?url';
import { FeedPending } from '../../../shell/pending.tsx';
import { ownTitle } from '../../../shell/title.ts';

// /u/<handle> (Commons): a person over their posts and comments, their home in the rail. The same address
// is the person's ActivityPub id, which federation answers first (README, web rules). Public;
// what the viewer sees of the person (blocked, tools) is personal, so the loader says no-store.

export const Route = createFileRoute('/u/$handle/')({
  validateSearch: parseProfileSearch,
  loaderDeps: ({ search }) => resolveProfileSearch(search),
  loader: async ({ params, deps }) => {
    const data = await loadProfile({
      data: { handle: params.handle, tab: deps.tab, sort: deps.sort, ...(deps.after ? { after: deps.after } : {}) },
    });
    if (!data) throw notFound();
    return data;
  },
  head: (context) => {
    const { loaderData, matches } = context;
    const { locale, site } = titleContext(matches);
    return {
      meta: [
        ...ownTitle(context, loaderData && profileTitle(locale, site, loaderData.person)),
        // A person who opted out of search stays out of it.
        ...(loaderData && (!loaderData.indexable || loaderData.state === 'deleted') ? [{ name: 'robots', content: 'noindex' }] : []),
      ],
      links: [
        { rel: 'stylesheet', href: profileCss },
        ...(loaderData?.hasFeed ? [atomLink(profileTitle(locale, site, loaderData.person), userPath(loaderData.person))] : []),
      ],
    };
  },
  component: Profile,
  // Moving between tabs or pages of a slow profile: the frame stays and the list's rows hold their places.
  pendingComponent: FeedPending,
});

function Profile() {
  return <ProfilePage data={Route.useLoaderData()} />;
}
