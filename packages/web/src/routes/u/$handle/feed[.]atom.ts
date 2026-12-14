import { createFileRoute } from '@tanstack/react-router';
import { answerFeed } from '../../-atom/answer.ts';

// /u/<handle>/feed.atom: a person's newest posts (not their comments) as an Atom feed, as a signed-out
// visitor sees them (-atom/answer.ts); 404 for an unknown or deleted person, as their page lists nothing then.
export const Route = createFileRoute('/u/$handle/feed.atom')({
  server: { handlers: { GET: ({ request, params }) => answerFeed(request, { kind: 'person', handle: params.handle }) } },
});
