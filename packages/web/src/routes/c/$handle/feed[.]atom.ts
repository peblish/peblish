import { createFileRoute } from '@tanstack/react-router';
import { answerFeed } from '../../-atom/answer.ts';

// /c/<handle>/feed.atom: a community's newest posts as an Atom feed, as a signed-out visitor sees them
// (-atom/answer.ts); 404 where its page is missing or gated.
export const Route = createFileRoute('/c/$handle/feed.atom')({
  server: { handlers: { GET: ({ request, params }) => answerFeed(request, { kind: 'community', handle: params.handle }) } },
});
