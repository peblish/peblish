import { createFileRoute } from '@tanstack/react-router';
import { FeedPage } from '../index/-feed/feed-page.tsx';
import { feedRoute } from '../index/-feed/route.ts';

export const Route = createFileRoute('/subscribed/')({
  ...feedRoute('subscribed', 'feed.subscribed'),
  component: SubscribedRoute,
});

function SubscribedRoute() {
  return <FeedPage path="/subscribed" data={Route.useLoaderData()} search={Route.useSearch()} />;
}
