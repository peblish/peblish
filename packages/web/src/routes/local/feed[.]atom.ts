import { createFileRoute } from '@tanstack/react-router';
import { answerFeed } from '../-atom/answer.ts';

// /local/feed.atom: Local's newest posts as an Atom feed, as a signed-out visitor sees them (-atom/answer.ts).
export const Route = createFileRoute('/local/feed.atom')({
  server: { handlers: { GET: ({ request }) => answerFeed(request, { kind: 'local' }) } },
});
