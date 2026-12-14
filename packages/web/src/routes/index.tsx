import { createFileRoute } from '@tanstack/react-router';
import { FeedPage } from './index/-feed/feed-page.tsx';
import { feedRoute } from './index/-feed/route.ts';
import { loadWelcome } from './index/-welcome/load.ts';
import { Welcome } from './index/-welcome/welcome.tsx';
import welcomeCss from './index/-welcome/welcome.css?url';

// The front page: Home, All as everyone sees it, the same feed signed in or not. The four feeds
// share one page (index/-feed); this file and its siblings only say which feed they are.
// A visitor (no session in the root loader) also gets the welcome above the first page of posts (index/-welcome).
const feed = feedRoute('home');

export const Route = createFileRoute('/')({
  ...feed,
  loader: {
    ...feed.loader,
    handler: async (context) => {
      const [posts, welcome] = await Promise.all([
        feed.loader.handler(context),
        context.parentMatchPromise.then((root) => (root.loaderData?.session === null && !context.deps.cursor ? loadWelcome() : null)),
      ]);
      return { ...posts, welcome };
    },
  },
  head: (context) => {
    const head = feed.head(context);
    return { ...head, links: [...head.links, { rel: 'stylesheet', href: welcomeCss }] };
  },
  component: Home,
});

function Home() {
  const data = Route.useLoaderData();
  return <FeedPage path="/" data={data} search={Route.useSearch()} welcome={data.welcome ? <Welcome welcome={data.welcome} /> : null} />;
}
